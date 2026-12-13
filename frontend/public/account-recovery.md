# TierX password and authenticator recovery

## I can still sign in

Open your profile → Security → Change password. Confirm your current password
and, if enrolled, a fresh code from your authenticator. Choose at least 15
characters and no more than 72 UTF-8 bytes. Sign back in on each device.
To switch phones, disable MFA using your old phone, then enroll the new one.

## I cannot sign in

Contact your installation's operator through a trusted channel. There is no
email or SMS reset. Never send anyone a password, setup key, QR image or code.
After identity verification, the operator can give you a temporary password
over a secure channel. Enter it at login, complete MFA if enabled, choose a
different password and sign in again. Password resets do not disable MFA.

Lost your authenticator? A platform administrator can verify your identity
and use Settings → Users → Disable MFA for a tenant account. Platform admins
need a host operator. Enroll a new device immediately after recovery.

## Host operators with root or equivalent Docker access

Verify identity independently. Run from the installation directory using the
same Compose files, environment and project as the running backend. Look up
the immutable account ID in the authenticated admin users API or, if locked
out, in the platform database (users.user_id, not _id). Confirm the account,
role and tenant before proceeding.

    docker compose exec backend python -m app.cli.manage_users reset-password --user-id USER_ID
    docker compose exec backend python -m app.cli.manage_users clear-mfa --user-id USER_ID

Use only the necessary command. Supply an operator reference and non-secret
reason. Use a private, unrecorded terminal; the generated temporary password
is shown once. Deliver it securely and have the user replace it immediately.
Both actions are audited and revoke sessions. Clearing MFA does not change
the password. No backup codes are issued.
