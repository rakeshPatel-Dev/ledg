import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, Loader2, Mail, Send } from "lucide-react";

import AppLogo from "@/components/common/app-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authRedirectUrl, supabase } from "@/lib/auth-client";
import { getAuthEmail } from "@/lib/auth-redirect";

export default function ForgotPasswordPage() {
  const location = useLocation();
  const [email, setEmail] = useState(() => getAuthEmail(location.state));
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        { redirectTo: authRedirectUrl("/reset-password") }
      );
      if (resetError) {
        setError(resetError.message ?? "Could not send the reset link");
        return;
      }
      setSent(true);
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
        {sent ? (
          <div className="text-center">
            <Mail className="mx-auto mb-4 size-16 text-primary" />
            <h1 className="text-2xl font-medium tracking-[-0.02em]">Check your email</h1>
            <p className="mt-2 text-sm font-medium text-muted-foreground">
              If an account exists for <strong>{email}</strong>, we sent a link to reset
              your password.
            </p>
            <Link to="/sign-in">
              <Button size="lg" className="mt-6 h-12 w-full text-base font-semibold">
                Back to sign in
              </Button>
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-6 text-center">
              <h1 className="text-2xl font-medium tracking-[-0.02em]">
                Reset your password
              </h1>
              <p className="mt-1 text-sm font-medium text-muted-foreground">
                Enter your email and we&apos;ll send you a reset link.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="email"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Email
                </label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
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
                    <Send className="size-4 mr-2" />
                    Send reset link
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
