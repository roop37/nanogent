"use client";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import {
  type AuthProvider,
  authFailure,
  emailError,
  nextPath,
  socialError,
} from "@/lib/auth-options";
import { Brand } from "./brand";
import { ProviderIcon } from "./provider-icon";
import { TerminalDemo } from "./terminal-demo";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Spinner } from "./ui/primitives";
export function AuthForm({
  signUp = false,
  providers,
  next,
  initialError,
  errorProvider,
}: {
  signUp?: boolean;
  providers: AuthProvider[];
  next?: string | undefined;
  initialError?: string | undefined;
  errorProvider?: AuthProvider | undefined;
}) {
  const destination = nextPath(next);
  const [social, setSocial] = useState<AuthProvider>();
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initialError ? socialError(initialError, errorProvider) : "");
  const [notice, setNotice] = useState("");
  return (
    <main className="auth-layout">
      <section className="auth-form-side">
        <Link href="/" className="wordmark">
          <Brand />
        </Link>
        <div className="auth-form">
          <header className="auth-heading">
            <h1>{signUp ? "Create an account" : "Sign in"}</h1>
            <p>
              {signUp
                ? "Run your first task and review the change."
                : "Open your tasks and review their changes."}
            </p>
          </header>
          <div className="auth-providers">
            {providers.map((provider) => (
              <Button
                key={provider}
                variant="outline"
                className="h-11 w-full"
                disabled={pending || !!social}
                onClick={async () => {
                  setSocial(provider);
                  setError("");
                  try {
                    const result = await authClient.signIn.social({
                      provider,
                      callbackURL: destination,
                      errorCallbackURL: `/sign-in?provider=${provider}&next=${encodeURIComponent(destination)}`,
                    });
                    if (result.error) {
                      setError(socialError(authFailure(result.error).code, provider));
                      setSocial(undefined);
                    }
                  } catch (caught) {
                    setError(socialError(authFailure(caught).code, provider));
                    setSocial(undefined);
                  }
                }}
              >
                {social === provider ? <Spinner /> : <ProviderIcon provider={provider} />}
                {social === provider
                  ? "Connecting…"
                  : `Continue with ${provider === "github" ? "GitHub" : "Google"}`}
              </Button>
            ))}
          </div>
          {providers.length > 0 && (
            <div className="auth-divider">
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
          )}
          <form
            className="auth-fields"
            onSubmit={async (event) => {
              event.preventDefault();
              if (pending || social) return;
              setPending(true);
              setError("");
              setNotice("");
              const form = new FormData(event.currentTarget);
              const email = String(form.get("email"));
              const password = String(form.get("password"));
              try {
                const result = signUp
                  ? await authClient.signUp.email({
                      email,
                      password,
                      name: String(form.get("name")),
                      callbackURL: destination,
                    })
                  : await authClient.signIn.email({ email, password });
                if (result.error) {
                  setError(emailError(authFailure(result.error), signUp));
                } else {
                  const session = await authClient.getSession();
                  if (session.data?.user) {
                    window.location.assign(destination);
                    return;
                  }
                  setNotice("Check your email to verify your account, then sign in.");
                }
              } catch (caught) {
                setError(emailError(authFailure(caught), signUp));
              }
              setPending(false);
            }}
          >
            {signUp && (
              <div>
                <label className="mb-2 block text-sm font-medium" htmlFor="name">
                  Name
                </label>
                <Input id="name" name="name" autoComplete="name" required maxLength={100} />
              </div>
            )}
            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="email">
                Email
              </label>
              <Input id="email" name="email" type="email" autoComplete="email" required />
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="password">
                Password
              </label>
              <div className="password-field">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={signUp ? "new-password" : "current-password"}
                  minLength={8}
                  maxLength={128}
                  required
                />
                <button
                  type="button"
                  className="quiet-icon"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
                </button>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {notice && <output className="block text-sm text-link">{notice}</output>}
            <Button type="submit" className="h-11 w-full" disabled={pending || !!social}>
              {pending ? "Please wait…" : signUp ? "Create account" : "Sign in"}
            </Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            {signUp ? "Already have an account? " : "New here? "}
            <Link
              className="font-medium text-link underline underline-offset-4"
              href={`${signUp ? "/sign-in" : "/sign-up"}?next=${encodeURIComponent(destination)}`}
            >
              {signUp ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </div>
      </section>
      <TerminalDemo />
    </main>
  );
}
