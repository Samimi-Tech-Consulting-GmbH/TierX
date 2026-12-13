"use client";

import { useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { authPost, useAuth } from "@/lib/auth";
import type { UserDocument } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

type Action = "password" | "mfa/start" | "mfa/disable" | "recover";
const labels = {
  password: "Change password",
  "mfa/start": "Enable MFA",
  "mfa/disable": "Disable MFA",
  recover: "Disable MFA",
};

export function SecurityAction({
  action,
  target,
  onSaved,
}: {
  action: Action;
  target?: UserDocument;
  onSaved?: () => void;
}) {
  const { user, token, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [setup, setSetup] = useState<{
    challenge: string;
    qr: string;
    manual_key: string;
  } | null>(null);
  function close() {
    setSetup(null);
    setError("");
    setOpen(false);
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setError("");
    if (action === "password" && data.new_password !== data.confirm) {
      setError("New passwords do not match.");
      return;
    }
    delete data.confirm;
    setBusy(true);
    try {
      if (setup) {
        await authPost(
          "mfa/enable",
          { challenge: setup.challenge, code: data.code },
          token,
        );
      } else if (action === "mfa/start") {
        setSetup(await authPost(action, data, token));
        return;
      } else if (target) {
        await authPost(
          "mfa/recover/" + encodeURIComponent(target.user_id),
          data,
          token,
        );
        close();
        toast.success("MFA disabled and user sessions revoked.");
        onSaved?.();
        return;
      } else {
        await authPost(action, data, token);
      }
      close();
      logout();
      toast.success(
        "Security settings updated. Sign in again with a fresh code if enrolled.",
      );
      router.replace("/login");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not update security settings",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant={action === "mfa/start" ? "default" : "outline"}
        onClick={() => setOpen(true)}
      >
        {labels[action]}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v && !busy) close();
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>{labels[action]}</DialogTitle>
          <DialogDescription>
            {target
              ? "Verify the identity of " +
                target.email +
                " before proceeding. This will sign them out."
              : setup
                ? "Scan with your authenticator app and enter the six-digit code within five minutes."
                : "Confirm your identity. Saving this change signs you out on all devices."}
          </DialogDescription>
          <form
            method="post"
            key={setup ? "verify" : "proof"}
            className="space-y-4"
            onSubmit={submit}
          >
            {setup ? (
              <>
                <Image
                  unoptimized
                  src={setup.qr}
                  alt="Authenticator setup QR code"
                  width={240}
                  height={240}
                  className="mx-auto bg-white"
                />
                <details>
                  <summary>Enter setup key manually</summary>
                  <code className="break-all">{setup.manual_key}</code>
                </details>
              </>
            ) : (
              <>
                {target && (
                  <label className="grid gap-2 text-sm">
                    Recovery reason (no secrets)
                    <Input name="reason" maxLength={256} required />
                  </label>
                )}
                <label className="grid gap-2 text-sm">
                  Your current password
                  <Input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                {action === "password" && (
                  <>
                    <label className="grid gap-2 text-sm">
                      New password
                      <Input
                        name="new_password"
                        type="password"
                        autoComplete="new-password"
                        minLength={15}
                        maxLength={72}
                        required
                      />
                      <span className="text-muted-foreground">
                        At least 15 characters, at most 72 UTF-8 bytes.
                      </span>
                    </label>
                    <label className="grid gap-2 text-sm">
                      Confirm new password
                      <Input
                        name="confirm"
                        type="password"
                        autoComplete="new-password"
                        required
                      />
                    </label>
                  </>
                )}
              </>
            )}
            {(setup || user?.mfa_enabled) && (
              <label className="grid gap-2 text-sm">
                Your authenticator code
                <Input
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  required
                />
              </label>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={close}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy
                  ? "Working…"
                  : action === "mfa/start" && !setup
                    ? "Show QR code"
                    : labels[action]}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AccountSecurity() {
  const { user } = useAuth();
  const enabled = user?.mfa_enabled;
  return (
    <section className="mx-auto max-w-3xl space-y-6 p-6">
      <p className="text-sm text-muted-foreground">
        Account settings / {user?.email}
      </p>
      <h1 className="flex items-center gap-2 text-2xl font-semibold">
        <ShieldCheck className="text-primary" /> Security
      </h1>
      <div className="divide-y rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="font-semibold">Password</h2>
            <p className="text-sm text-muted-foreground">
              Changing your password ends all active sessions.
            </p>
          </div>
          <SecurityAction action="password" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div className="max-w-md">
            <h2 className="font-semibold">
              Authenticator app · {enabled ? "Enabled" : "Off"}
            </h2>
            <p className="text-sm text-muted-foreground">
              Use a six-digit code in addition to your password. If you lose
              your device, contact your administrator.
            </p>
          </div>
          <SecurityAction action={enabled ? "mfa/disable" : "mfa/start"} />
        </div>
      </div>
    </section>
  );
}
