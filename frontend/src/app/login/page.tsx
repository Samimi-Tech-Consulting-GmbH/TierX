"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Eye, EyeOff, TriangleAlert } from "lucide-react";
import {
  authPost,
  useAuth,
  getPostLoginRoute,
  type Challenge,
} from "@/lib/auth";
import { TierXLogo } from "@/components/tierx-logo";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const LOGIN_ERRORS: Record<string, string> = {
  "Too many attempts": "Zu viele Versuche. Bitte später erneut versuchen.",
  "Invalid or already used code":
    "Ungültiger oder bereits verwendeter Code. Bitte einen neuen Code eingeben.",
  "Challenge expired": "Anmeldung abgelaufen. Bitte erneut anmelden.",
  "Choose a different password":
    "Bitte erneut anmelden und ein anderes Passwort wählen.",
  "Invalid email or password": "E-Mail-Adresse oder Passwort ist ungültig.",
};

function translateLoginError(err: unknown): string {
  const detail = err instanceof Error ? err.message : "";
  return (
    LOGIN_ERRORS[detail] ?? "Anmeldung fehlgeschlagen. Bitte erneut versuchen."
  );
}

export default function LoginPage() {
  const { login, verify, user } = useAuth();
  const [pending, setPending] = useState<Challenge | null>(null);
  const router = useRouter();

  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) router.replace(getPostLoginRoute(user));
  }, [user, router]);

  useEffect(() => {
    const base =
      process.env.NEXT_PUBLIC_TIERX_API_URL ??
      process.env.NEXT_PUBLIC_API_URL ??
      "";
    let active = true;
    fetch(`${base}/api/v1/installation/status`, { cache: "no-store" })
      .then((response) => response.json())
      .then((status) => {
        if (active && status.wizard_available) router.replace("/installation");
      })
      .catch(() => {
        /* Existing login error handling reports API connectivity errors. */
      });
    return () => {
      active = false;
    };
  }, [router]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Read the displayed values, including autofill without React change events.
    const fields = new FormData(e.currentTarget);
    const email = String(fields.get("email") ?? "");
    const password = String(fields.get("password") ?? "");
    setError("");
    setSubmitting(true);
    try {
      if (pending?.step === "replace") {
        const next = String(fields.get("new_password"));
        if (
          next !== fields.get("confirm") ||
          [...next].length < 15 ||
          new TextEncoder().encode(next).length > 72
        ) {
          setError(
            "Passwörter müssen übereinstimmen. Mindestens 15 Zeichen, maximal 72 UTF-8-Bytes.",
          );
          return;
        }
        await authPost("replace", {
          challenge: pending.challenge,
          new_password: next,
        });
        setPending(null);
        toast.success("Passwort geändert. Bitte erneut anmelden.");
        return;
      }
      const loggedIn = pending
        ? await verify(pending.challenge, String(fields.get("code")), remember)
        : await login(email, password, remember);
      if ("challenge" in loggedIn) {
        setPending(loggedIn);
        setShowPassword(false);
        return;
      }
      router.push(getPostLoginRoute(loggedIn));
    } catch (err) {
      setError(translateLoginError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      lang="de"
      className="grid min-h-screen w-full bg-background text-foreground lg:grid-cols-2"
    >
      {/* Artwork panel — 720x900 half of the 1440 design frame */}
      <div className="relative hidden overflow-hidden bg-black lg:block">
        <Image
          src="/login-hero.png"
          alt=""
          fill
          priority
          sizes="50vw"
          className="object-cover"
        />
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-[336px]">
          <div className="flex items-center justify-center gap-3">
            <TierXLogo className="h-10 w-auto" />
          </div>

          <h1 className="mt-[51px] text-center text-2xl font-bold">
            Willkommen zurück
          </h1>
          <p className="mt-4 text-center text-base text-muted-foreground">
            Melden Sie sich bei Ihrem Konto an
          </p>

          <form
            key={pending?.step ?? "login"}
            id="login-form"
            method="post"
            onSubmit={handleSubmit}
            className="mt-10"
          >
            {error && (
              <div
                role="alert"
                className="mb-6 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {pending ? (
              <div className="space-y-4">
                {pending.step === "mfa" ? (
                  <>
                    <Label htmlFor="code">Code aus der Authenticator-App</Label>
                    <Input
                      id="code"
                      name="code"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      autoComplete="one-time-code"
                      autoFocus
                    />
                  </>
                ) : (
                  <>
                    <p>
                      Ersetzen Sie Ihr temporäres Passwort (mindestens 15
                      Zeichen, maximal 72 UTF-8-Bytes).
                    </p>
                    <Input
                      name="new_password"
                      aria-label="Neues Passwort"
                      placeholder="Neues Passwort"
                      type="password"
                      autoComplete="new-password"
                      required
                      autoFocus
                    />
                    <Input
                      name="confirm"
                      aria-label="Passwort bestätigen"
                      placeholder="Passwort bestätigen"
                      type="password"
                      autoComplete="new-password"
                      required
                    />
                  </>
                )}
                <button
                  type="button"
                  className="text-sm text-primary"
                  disabled={submitting}
                  onClick={() => {
                    setPending(null);
                    setError("");
                  }}
                >
                  Zurück zur Anmeldung
                </button>
              </div>
            ) : (
              <>
                <Label
                  htmlFor="email"
                  className="text-sm font-normal text-foreground"
                >
                  Benutzername
                </Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="Geben Sie Ihren Benutzernamen ein"
                  className="mt-3 h-[50px] bg-muted px-4 text-sm"
                  required
                  autoFocus
                  autoComplete="username"
                />

                <Label
                  htmlFor="password"
                  className="mt-6 text-sm font-normal text-foreground"
                >
                  Passwort
                </Label>
                <div className="relative mt-3">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="Geben Sie Ihr Passwort ein"
                    className="h-[50px] bg-muted px-4 pr-11 text-sm"
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={
                      showPassword ? "Passwort verbergen" : "Passwort anzeigen"
                    }
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>

                <div className="mt-6 flex items-center justify-between gap-3">
                  <Label
                    htmlFor="remember"
                    className="gap-2 text-sm font-normal text-foreground"
                  >
                    <Checkbox
                      id="remember"
                      checked={remember}
                      onCheckedChange={(value) => setRemember(Boolean(value))}
                    />
                    Angemeldet bleiben
                  </Label>
                  <Link
                    href="/account-recovery.md"
                    className="text-sm text-primary transition-colors hover:text-primary/80"
                  >
                    Passwort vergessen?
                  </Link>
                </div>
              </>
            )}

            <Button
              type="submit"
              className="mt-6 h-[50px] w-full rounded-md text-base"
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <div className="size-4 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent" />
                  Anmeldung läuft...
                </>
              ) : pending?.step === "replace" ? (
                "Passwort ändern"
              ) : (
                "Anmelden"
              )}
            </Button>
          </form>

          <div className="mt-10 text-center text-xs text-muted-foreground">
            <Link href="/legal/source" className="underline">
              AGPL-Quellcode
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
