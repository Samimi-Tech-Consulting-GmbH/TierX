"""Interactive recovery for operators with backend shell access."""

import argparse
import secrets
import sys
from tierx_runtime import normalize_environment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["reset-password", "clear-mfa"])
    parser.add_argument("--user-id", required=True)
    args = parser.parse_args()
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        parser.error("Use an interactive terminal")
    normalize_environment()
    from app.db.mongodb import DatabaseManager
    from app.models.user import User
    from app.services.account_security import change, clear_mfa
    from app.services.user_service import UserService

    DatabaseManager.initialize()
    user = User.objects(user_id=args.user_id).first()
    if not user:
        parser.error("Unknown user ID")
    print(
        "Database:",
        User._get_db().name,
        "Account:",
        user.email,
        "Role:",
        user.role,
        "Tenant:",
        user.tenant_id,
    )
    operator = input("Operator reference: ").strip()
    reason = input("Reason (no secrets): ").strip()
    if (
        not operator
        or not reason
        or input(f"Type {args.action} to confirm: ") != args.action
    ):
        parser.error("Cancelled")
    if args.action == "clear-mfa":
        clear_mfa(user, "operator:" + operator, reason)
        print("MFA cleared; sessions revoked.")
    else:
        temporary = secrets.token_urlsafe(24)
        change(
            user,
            args.action,
            "operator:" + operator,
            {
                "hashed_password": UserService.hash_password(temporary),
                "must_change_password": True,
            },
            reason,
        )
        print("Sessions revoked. Temporary password (shown once):", temporary)


if __name__ == "__main__":
    main()
