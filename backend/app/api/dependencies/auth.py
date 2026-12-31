import re

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt as pyjwt

from app.core.security import decode_access_token
from app.models.tenant import Tenant
from app.models.user import User
from starlette.concurrency import run_in_threadpool
from app.schemas.user import AuthenticatedUser, UserRole

bearer_scheme = HTTPBearer()

# TENANT_VIEWER is denied by default. It may only send GET requests to the
# paths below: its own identity, the tenant name shown in the shell, and the
# alerts and clusters of its tenant with their analysis results. Tenant
# ownership is still checked per route by verify_tenant_access. A new route is
# closed to viewers until it is added here on purpose.
_ID = r"[^/]+"
_TENANT = rf"/tenants/{_ID}"
VIEWER_READ_PATHS = tuple(
    re.compile(pattern)
    for pattern in (
        r"/api/v1/auth/me",
        rf"/api/v1{_TENANT}",
        rf"/api/v1{_TENANT}/alerts",
        rf"/api/v1{_TENANT}/alerts/{_ID}",
        rf"/api/v1{_TENANT}/alerts/{_ID}/analysis/runs",
        rf"/api/v1{_TENANT}/clusters",
        rf"/api/v1{_TENANT}/clusters/{_ID}",
        rf"/api/v1{_TENANT}/clusters/{_ID}/alerts",
        rf"/api/v1{_TENANT}/clusters/{_ID}/summary/history",
        rf"/api/v1{_TENANT}/clusters/{_ID}/analysis/runs",
        rf"/api/v2{_TENANT}/(?:alerts|clusters)/{_ID}/investigations",
        rf"/api/v2{_TENANT}/alerts/{_ID}/workflow-analyses",
        rf"/api/v2{_TENANT}/alerts/{_ID}/feedback",
        rf"/api/v2{_TENANT}/alerts/{_ID}/memberships",
        rf"/api/v2{_TENANT}/investigation-list/(?:alerts|clusters)",
        rf"/api/v2{_TENANT}/clusters/{_ID}",
    )
)


LOCKED_TENANT_STATUSES = {"SUSPENDED", "DELETED"}


def viewer_may_request(method: str, path: str) -> bool:
    return method == "GET" and any(p.fullmatch(path) for p in VIEWER_READ_PATHS)


def session_user(payload):
    user = User.objects(user_id=payload["sub"], is_active=True).first()
    if (
        not user
        or user.must_change_password
        or user.session_version != payload.get("sv", 0)
        or ("sv" not in payload and user.mfa_enabled)
    ):
        raise HTTPException(401, "Session expired")
    if user.tenant_id:
        # Suspending or deleting a tenant locks its users out of every route.
        # Platform administrators carry no tenant and keep access to manage it.
        tenant = Tenant.objects(tenant_id=user.tenant_id).only("status").first()
        if not tenant or tenant.status in LOCKED_TENANT_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tenant access is suspended.",
            )
    return user


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> AuthenticatedUser:
    token = credentials.credentials
    try:
        payload = decode_access_token(token)
    except pyjwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
        )
    except pyjwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
        )

    user = await run_in_threadpool(session_user, payload)
    if user.role == UserRole.TENANT_VIEWER.value and not viewer_may_request(
        request.method, request.url.path
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="TENANT_VIEWER can only read alerts and clusters.",
        )
    return AuthenticatedUser(
        user_id=user.user_id,
        email=user.email,
        role=user.role,
        tenant_id=user.tenant_id,
        session_version=user.session_version,
    )


def require_platform_admin(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    if user.role != UserRole.PLATFORM_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation requires PLATFORM_ADMIN role.",
        )
    return user


def require_tenant_admin(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    if user.role not in (UserRole.PLATFORM_ADMIN, UserRole.TENANT_ADMIN):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation requires TENANT_ADMIN or PLATFORM_ADMIN role.",
        )
    return user


def require_tenant_admin_only(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    """Tenant self-service settings/onboarding for TENANT_ADMIN only (not PLATFORM_ADMIN)."""
    if user.role != UserRole.TENANT_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation requires TENANT_ADMIN role.",
        )
    return user


def verify_tenant_access(
    tenant_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
) -> str:
    """Ensure the authenticated user is allowed to access this tenant's resources.

    PLATFORM_ADMIN can access any tenant.  All other roles must match
    the tenant_id embedded in their JWT claim against the URL path parameter.
    """
    if user.role == UserRole.PLATFORM_ADMIN:
        return tenant_id
    if user.tenant_id != tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: tenant context mismatch.",
        )
    return tenant_id
