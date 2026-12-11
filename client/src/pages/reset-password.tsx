import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2, KeyRound } from "lucide-react";

import AppLogo from "@/components/common/app-logo";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { PasswordStrength, passwordRuleError } from "@/components/ui/password-strength";
import { supabase } from "@/lib/auth-client";

type Status = "checking" | "ready" | "invalid" | "done";

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setStatus(data.session ? "ready" : "invalid");
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" || session) setStatus("ready");
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const ruleError = passwordRuleError(password);
    if (ruleError) {
      setError(ruleError);
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }

    setLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message || "Could not update your password");
        return;
      }
      await supabase.auth.signOut();
      setStatus("done");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-between px-6 py-6 sm:py-8">
      <header className="flex items-center justify-between pt-2">
        <Link
          to="/sign-in"
          className="inline-flex size-10 items-center justify-center rounded-full bg-secondary/80 text-foreground transition-all hover:bg-secondary active:scale-95 border border-white/20 dark:border-white/10"
          aria-label="Back to sign in"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div className="flex items-center gap-2">
          <AppLogo className="size-9 rounded-xl shadow-sm" imgClassName="size-5" />
          <span className="text-xl font-bold tracking-tight">Ledg</span>
        </div>
        <div className="size-10" aria-hidden="true" />
      </header>

      <main className="my-auto w-full py-6">
        {status === "checking" && (
          <div className="flex flex-col items-center gap-3 text-center">
            <Loader2 className="size-8 animate-spin text-primary" />
            <p className="text-sm font-medium text-muted-foreground">
              Verifying your reset link…
            </p>
          </div>
        )}

        {status === "invalid" && (
          <div className="text-center">
            <KeyRound className="mx-auto mb-4 size-16 text-muted-foreground" />
            <h1 className="text-2xl font-medium tracking-[-0.02em]">Link expired</h1>
            <p className="mt-2 text-sm font-medium text-muted-foreground">
              This password reset link is invalid or has expired. Request a new one.
            </p>
            <Button
              size="lg"
              className="mt-6 h-12 w-full text-base font-semibold"
              onClick={() => navigate("/forgot-password")}
            >
              Request a new link
            </Button>
          </div>
        )}

        {status === "done" && (
          <div className="text-center">
            <CheckCircle2 className="mx-auto mb-4 size-16 text-emerald-500" />
            <h1 className="text-2xl font-medium tracking-[-0.02em]">Password updated</h1>
            <p className="mt-2 text-sm font-medium text-muted-foreground">
              Sign in with your new password.
            </p>
            <Button
              size="lg"
              className="mt-6 h-12 w-full text-base font-semibold"
              onClick={() => navigate("/sign-in", { replace: true })}
            >
              Sign in
            </Button>
          </div>
        )}

        {status === "ready" && (
          <>
            <div className="mb-6 text-center">
              <h1 className="text-2xl font-medium tracking-[-0.02em]">
                Choose a new password
              </h1>
              <p className="mt-1 text-sm font-medium text-muted-foreground">
                Make it something you haven&apos;t used before.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  New password
                </label>
                <PasswordInput
                  id="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <PasswordStrength password={password} />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="confirm-password"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Confirm password
                </label>
                <PasswordInput
                  id="confirm-password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Repeat your new password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>

              {error && <p className="text-xs font-medium text-destructive">{error}</p>}

              <Button
                type="submit"
                size="lg"
                disabled={loading}
                className="h-12 w-full text-base font-semibold"
              >
                {loading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <>
                    <KeyRound className="size-4 mr-2" />
                    Update password
                  </>
                )}
              </Button>
            </form>
          </>
        )}
      </main>

      <footer className="pb-4 text-center text-xs font-medium text-muted-foreground">
        Track spending in under five seconds.
      </footer>
    </div>
  );
}
