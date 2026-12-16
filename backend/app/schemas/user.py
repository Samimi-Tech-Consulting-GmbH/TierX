from datetime import datetime
from enum import Enum
from typing import Optional
from pydantic import BaseModel, Field, EmailStr, ConfigDict


class UserRole(str, Enum):
    PLATFORM_ADMIN = "PLATFORM_ADMIN"
    TENANT_ADMIN = "TENANT_ADMIN"
    TENANT_OPERATOR = "TENANT_OPERATOR"
    # Read-only access to the alerts and clusters of one tenant.
    TENANT_VIEWER = "TENANT_VIEWER"


from typing import Annotated
from pydantic import AfterValidator


def validate_password(value: str) -> str:
    if len(value) < 15 or len(value.encode()) > 72:
        raise ValueError("Use at least 15 characters and at most 72 UTF-8 bytes")
    return value


NewPassword = Annotated[str, AfterValidator(validate_password)]


class UserCreate(BaseModel):
    email: EmailStr
    password: NewPassword
    role: UserRole
    tenant_id: Optional[str] = Field(
        None, description="Required for every role except PLATFORM_ADMIN"
    )


class TenantUserCreate(BaseModel):
    """Schema for tenant-scoped user creation (tenant_id comes from the URL)."""

    email: EmailStr
    password: NewPassword
    role: UserRole = Field(
        UserRole.TENANT_OPERATOR,
        description="Role to assign; TENANT_ADMIN callers can only create TENANT_OPERATOR or TENANT_VIEWER",
    )


class UserOut(BaseModel):
    mfa_enabled: bool = False
    user_id: str
    email: EmailStr
    role: UserRole
    tenant_id: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[str] = None


class UserDocument(UserOut):
    id: Optional[str] = Field(None, alias="_id")

    model_config = ConfigDict(populate_by_name=True)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class AuthenticatedUser(BaseModel):
    session_version: int = 0
    user_id: str
    email: str
    role: UserRole
    tenant_id: Optional[str] = None
