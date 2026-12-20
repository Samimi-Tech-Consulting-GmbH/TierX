from datetime import datetime, timezone
import mongoengine as me


class User(me.Document):
    user_id = me.StringField(required=True, unique=True)
    email = me.StringField(required=True, unique=True)
    hashed_password = me.StringField(required=True)
    session_version = me.IntField(default=0)
    must_change_password = me.BooleanField(default=False)
    mfa_secret = me.StringField()
    mfa_step = me.LongField()

    @property
    def mfa_enabled(self):
        return bool(self.mfa_secret)
    role = me.StringField(
        required=True,
        choices=["PLATFORM_ADMIN", "TENANT_ADMIN", "TENANT_OPERATOR", "TENANT_VIEWER"],
    )
    tenant_id = me.StringField(null=True)
    is_active = me.BooleanField(default=True)
    created_at = me.DateTimeField(default=lambda: datetime.now(timezone.utc))
    updated_at = me.DateTimeField(default=lambda: datetime.now(timezone.utc))
    created_by = me.StringField(null=True)
    updated_by = me.StringField(null=True)

    meta = {
        "collection": "users",
        "db_alias": "default",
        "indexes": ["user_id", "email", "tenant_id", "role"],
    }
