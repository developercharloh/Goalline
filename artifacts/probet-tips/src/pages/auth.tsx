import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAuthMeQueryKey,
  useSignIn,
  useSignInAffiliatePortal,
  useSignUp,
} from "@workspace/api-client-react";
import { AlertCircle, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import { BrandArtwork, Logo } from "@/components/brand";
import { errMsg } from "@/lib/probet";
import { isAdminPortalHost, isReferralPortalHost, USER_APP_URL } from "@/lib/portal-host";

function AuthFrame({ children, title, subtitle }: { children: ReactNode; title: string; subtitle: string }) {
  return (
    <main className="min-h-[100dvh] grid lg:grid-cols-2">
      <section className="hidden lg:flex flex-col justify-center items-center gap-6 p-12 relative overflow-hidden">
        <div className="absolute h-96 w-96 rounded-full bg-[hsl(143_50%_35%/.24)] blur-3xl" />
        <BrandArtwork className="relative w-full max-w-[26rem] rounded-3xl shadow-2xl" />
        <p className="relative max-w-sm text-center text-muted-foreground">Football insights, VIP predictions, and a secure wallet.</p>
      </section>
      <section className="flex items-center justify-center px-4 py-10">
        <div className="glass w-full max-w-lg rounded-3xl p-6 md:p-8">
          <div className="text-center mb-6">
            <Logo className="h-14 w-14 mx-auto lg:hidden" />
            <h1 className="font-display text-3xl font-extrabold mt-2">{title}</h1>
            <p className="text-sm text-muted-foreground mt-2">{subtitle}</p>
          </div>
          {children}
        </div>
      </section>
    </main>
  );
}
function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/sign-in") || value.startsWith("/sign-up")) return "/dashboard";
  return value;
}

function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return <div className="flex items-start gap-2 rounded-xl border border-loss/40 bg-loss/10 p-3 text-sm text-loss" role="alert" data-testid="auth-error"><AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />{message}</div>;
}

function Field({
  label,
  name,
  type = "text",
  autoComplete,
  placeholder,
  minLength,
  maxLength,
}: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
}) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const isPassword = type === "password";
  const inputType = isPassword && passwordVisible ? "text" : type;
  const inputId = `auth-${name}`;
  const icons = name === "email" || name === "identifier" ? <Mail className="h-4 w-4" /> : name === "username" || name === "fullName" ? <UserRound className="h-4 w-4" /> : name.includes("password") ? <LockKeyhole className="h-4 w-4" /> : null;
  return (
    <div className="grid gap-1.5 text-sm font-semibold">
      <label htmlFor={inputId}>{label}</label>
      <span className="relative flex items-center">
        {icons && <span aria-hidden="true" className="absolute left-3 text-muted-foreground">{icons}</span>}
        <input
          id={inputId}
          name={name}
          type={inputType}
          autoComplete={autoComplete}
          placeholder={placeholder}
          required
          minLength={minLength}
          maxLength={maxLength}
          className={`w-full rounded-xl border border-border bg-background/70 py-3 ${icons ? "pl-10" : "pl-3"} ${isPassword ? "pr-12" : "pr-3"} outline-none focus:border-primary`}
          data-testid={`input-${name}`}
        />
        {isPassword && (
          <button
            type="button"
            aria-label={passwordVisible ? "Hide password" : "Show password"}
            aria-pressed={passwordVisible}
            title={passwordVisible ? "Hide password" : "Show password"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setPasswordVisible((visible) => !visible)}
            className="absolute right-2 grid h-9 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            data-testid={`toggle-${name}-visibility`}
          >
            {passwordVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          </button>
        )}
      </span>
    </div>
  );
}

export function SignUpPage() {
  const signUp = useSignUp();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(window.location.search);
  const requestedReturnTo = params.get("returnTo");
  const returnTo = safeReturnTo(requestedReturnTo);
  const [validationError, setValidationError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError("");
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const password = String(values.password ?? "");
    const confirmPassword = String(values.confirmPassword ?? "");
    if (password !== confirmPassword) {
      setValidationError("Passwords do not match.");
      return;
    }
    signUp.mutate({
      data: {
        email: String(values.email ?? "").trim(),
        username: String(values.username ?? "").trim(),
        fullName: String(values.fullName ?? "").trim(),
        phone: String(values.phone ?? "").trim(),
        country: String(values.country ?? "").trim(),
        password,
        confirmPassword,
        ...(params.get("ref") ? { referralCode: params.get("ref")!.trim().toUpperCase() } : {}),
      },
    }, {
      onSuccess: () => {
        queryClient.setQueryData(getGetAuthMeQueryKey(), { account: null, legacySession: false });
        void queryClient.invalidateQueries({ queryKey: getGetAuthMeQueryKey() });
        setLocation(`/sign-in?returnTo=${encodeURIComponent(returnTo)}&created=1`);
      },
    });
  }

  return (
    <AuthFrame title="Create Account" subtitle="Enter your details to create an account.">
      <form onSubmit={submit} className="grid gap-4" data-testid="form-signup">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" name="fullName" autoComplete="name" minLength={2} maxLength={100} />
          <Field label="Username" name="username" autoComplete="username" placeholder="Letters, numbers or _" minLength={3} maxLength={24} />
        </div>
        <Field label="Email address" name="email" type="email" autoComplete="email" maxLength={254} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone number" name="phone" type="tel" autoComplete="tel" placeholder="+254…" minLength={7} maxLength={24} />
          <Field label="Country" name="country" autoComplete="country-name" minLength={2} maxLength={80} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={4} maxLength={128} />
          <Field label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" minLength={4} maxLength={128} />
        </div>
        <FormError message={validationError || (signUp.error ? errMsg(signUp.error) : "")} />
        <button disabled={signUp.isPending} className="btn-blue rounded-xl py-3 font-bold disabled:opacity-60" data-testid="button-signup">
          {signUp.isPending ? "Creating account…" : "Sign Up"}
        </button>
        <p className="text-center text-sm text-muted-foreground">
          Already have an account? <Link href={`/sign-in?returnTo=${encodeURIComponent(returnTo)}`} className="font-bold text-primary">Sign in</Link>
        </p>
        {import.meta.env.VITE_CLERK_PUBLISHABLE_KEY && (
          <p className="text-center text-xs text-muted-foreground">
            To link an older account, <Link href="/legacy-sign-in" className="text-primary underline">sign in to your previous account</Link> first.
          </p>
        )}
      </form>
    </AuthFrame>
  );
}

export function SignInPage() {
  const signIn = useSignIn();
  const affiliateSignIn = useSignInAffiliatePortal();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const referralPortal = isReferralPortalHost();
  const params = new URLSearchParams(window.location.search);
  const requestedReturnTo = params.get("returnTo");
  const returnTo = safeReturnTo(requestedReturnTo);
  const accountCreated = params.get("created") === "1";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const onSuccess = (result: { account: NonNullable<ReturnType<typeof useSignIn>["data"]>["account"] }) => {
        queryClient.setQueryData(getGetAuthMeQueryKey(), { account: result.account, legacySession: false });
        queryClient.invalidateQueries();
        setLocation(requestedReturnTo ? returnTo : isAdminPortalHost() || isReferralPortalHost() ? "/" : returnTo);
      };
    if (referralPortal) {
      affiliateSignIn.mutate({
        data: {
          email: String(values.identifier ?? "").trim().toLowerCase(),
          password: String(values.password ?? ""),
        },
      }, { onSuccess });
    } else {
      signIn.mutate({
        data: {
          identifier: String(values.identifier ?? "").trim(),
          password: String(values.password ?? ""),
        },
      }, { onSuccess });
    }
  }

  const isPending = referralPortal ? affiliateSignIn.isPending : signIn.isPending;
  const error = referralPortal ? affiliateSignIn.error : signIn.error;

  return (
    <AuthFrame
      title="Welcome Back"
      subtitle={referralPortal ? "Sign in with your ProBet email and affiliate password issued by the main admin." : "Sign in with your email or username and password."}
    >
      <form onSubmit={submit} className="grid gap-4" data-testid="form-signin">
        {accountCreated && <p className="rounded-xl border border-win/30 bg-win/10 p-3 text-sm text-win" role="status">Account created. Sign in to continue.</p>}
        <Field
          label={referralPortal ? "Email address" : "Email or username"}
          name="identifier"
          type={referralPortal ? "email" : "text"}
          autoComplete={referralPortal ? "email" : "username"}
          placeholder={referralPortal ? "Email address" : "Email address or username"}
          maxLength={254}
        />
        <Field label="Password" name="password" type="password" autoComplete="current-password" minLength={1} maxLength={128} />
        <FormError message={error ? errMsg(error) : ""} />
        <button disabled={isPending} className="btn-blue rounded-xl py-3 font-bold disabled:opacity-60" data-testid="button-signin">
          {isPending ? "Signing in…" : "Sign In"}
        </button>
        <p className="text-center text-sm text-muted-foreground">
          {referralPortal ? (
            <>Affiliate access is issued by the main administrator. <a href={`${USER_APP_URL}`} className="font-bold text-primary">Open ProBet Tips</a></>
          ) : (
            <>New to ProBet Tips? <Link href="/sign-up" className="font-bold text-primary">Create account</Link></>
          )}
        </p>
        {import.meta.env.VITE_CLERK_PUBLISHABLE_KEY && (
          <p className="text-center text-xs text-muted-foreground">
            Need data from an older account? <Link href="/legacy-sign-in" className="text-primary underline">Sign in to link it</Link>
          </p>
        )}
      </form>
    </AuthFrame>
  );
}
