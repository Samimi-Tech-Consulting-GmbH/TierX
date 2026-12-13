import base64
import io
from typing import Literal

import pyotp
import qrcode
from fastapi import APIRouter, HTTPException, Depends, Request, Response
from pydantic import BaseModel, Field
from qrcode.image.svg import SvgPathImage

from app.api.dependencies.auth import get_current_user, require_platform_admin
from app.core.security import create_access_token
from app.models.user import User
from app.schemas.user import (
    AuthenticatedUser,
    LoginRequest,
    NewPassword,
    TokenResponse,
    UserOut,
    UserRole,
)
from app.services import account_security as security
from app.services.user_service import UserService

router = APIRouter(prefix="/auth", tags=["Authentication"])


class Challenge(BaseModel):
    challenge: str
    step: Literal["mfa", "replace"]


class Verification(BaseModel):
    challenge: str
    code: str


class Replacement(BaseModel):
    challenge: str
    new_password: NewPassword


class Proof(BaseModel):
    password: str
    code: str = ""


class PasswordChange(Proof):
    new_password: NewPassword


class Recovery(Proof):
    reason: str = Field(min_length=1, max_length=256)


def finish(user):
    if user.must_change_password:
        return security.challenge(user, "replace")
    return TokenResponse(
        access_token=create_access_token(
            user_id=user.user_id,
            email=user.email,
            role=user.role,
            tenant_id=user.tenant_id,
            session_version=user.session_version,
        )
    )


@router.post("/login", response_model=TokenResponse | Challenge)
def login(credentials: LoginRequest, request: Request):
    user = security.check_password(request, credentials.email, credentials.password)
    if user.mfa_enabled:
        return security.challenge(user, "mfa")
    return finish(user)


@router.post("/verify", response_model=TokenResponse | Challenge)
def verify(body: Verification):
    user, doc = security.load(body.challenge, "mfa")
    security.verify_code(user, body.code)
    security.consume(doc)
    return finish(user)


def update_password(user, password, challenge=None):
    if UserService.verify_password(password, user.hashed_password):
        raise HTTPException(422, "Choose a different password")
    if challenge:
        security.consume(challenge)
    security.change(
        user,
        "change-password",
        user.user_id,
        {
            "hashed_password": UserService.hash_password(password),
            "must_change_password": False,
        },
    )
    return {"ok": True}


@router.post("/replace")
def replace(body: Replacement):
    user, doc = security.load(body.challenge, "replace")
    if not user.must_change_password:
        raise HTTPException(401, "Challenge expired")
    return update_password(user, body.new_password, doc)


def reauthenticate(request, current, proof):
    user = User.objects(user_id=current.user_id, is_active=True).first()
    if not user or user.session_version != current.session_version:
        raise HTTPException(401, "Session expired")
    security.check_password(request, user.email, proof.password, user)
    if user.mfa_enabled:
        security.verify_code(user, proof.code)
    return user


@router.post("/password")
def password(
    body: PasswordChange,
    request: Request,
    current: AuthenticatedUser = Depends(get_current_user),
):
    return update_password(reauthenticate(request, current, body), body.new_password)


@router.post("/mfa/start")
def start(
    body: Proof,
    request: Request,
    response: Response,
    current: AuthenticatedUser = Depends(get_current_user),
):
    user = reauthenticate(request, current, body)
    if user.mfa_enabled:
        raise HTTPException(409, "Already enabled")
    secret = pyotp.random_base32()
    encrypted = security.encrypt(user, secret)
    uri = pyotp.TOTP(secret).provisioning_uri(name=user.email, issuer_name="TierX")
    image = io.BytesIO()
    qrcode.make(uri, image_factory=SvgPathImage).save(image)
    response.headers["Cache-Control"] = "no-store"
    return {
        **security.challenge(user, "enroll", secret=encrypted),
        "qr": "data:image/svg+xml;base64,"
        + base64.b64encode(image.getvalue()).decode(),
        "manual_key": secret,
    }


@router.post("/mfa/enable")
def enable(body: Verification, current: AuthenticatedUser = Depends(get_current_user)):
    user, doc = security.load(body.challenge, "enroll")
    if (
        user.user_id != current.user_id
        or user.session_version != current.session_version
        or user.mfa_enabled
    ):
        raise HTTPException(403, "Invalid enrollment")
    step = security.verify_code(user, body.code, doc["secret"])
    security.consume(doc)
    security.change(
        user,
        "enable-mfa",
        user.user_id,
        {"mfa_secret": doc["secret"], "mfa_step": step},
    )
    return {"ok": True}


@router.post("/mfa/disable")
def disable(
    body: Proof,
    request: Request,
    current: AuthenticatedUser = Depends(get_current_user),
):
    user = reauthenticate(request, current, body)
    if not user.mfa_enabled:
        raise HTTPException(409, "Already disabled")
    security.clear_mfa(user, user.user_id, "self-service")
    return {"ok": True}


@router.post("/mfa/recover/{user_id}")
def recover(
    user_id: str,
    body: Recovery,
    request: Request,
    current: AuthenticatedUser = Depends(require_platform_admin),
):
    target = User.objects(user_id=user_id).first()
    if (
        not target
        or target.role == UserRole.PLATFORM_ADMIN
        or not target.tenant_id
        or user_id == current.user_id
    ):
        raise HTTPException(403, "Only tenant accounts can be recovered here")
    if not body.reason.strip() or not target.mfa_enabled:
        raise HTTPException(422, "Provide a reason for an enrolled account")
    admin = reauthenticate(request, current, body)
    security.clear_mfa(target, admin.user_id, body.reason.strip())
    return {"ok": True}


@router.get("/me", response_model=UserOut)
def get_me(current_user: AuthenticatedUser = Depends(get_current_user)):
    return UserService.get_user_by_id(current_user.user_id)
