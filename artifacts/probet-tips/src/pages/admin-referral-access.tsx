import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAdminReferralPortalAccessQueryKey,
  useGetAdminReferralPortalAccess,
  useRegisterReferralAffiliate,
  useResetReferralAffiliatePassword,
  useUpdateAdminReferralPortalAccess,
  type AdminReferralPortalAccess,
  type ReferralAffiliateCredential,
} from "@workspace/api-client-react";
import { Check, Copy, ExternalLink, KeyRound, UserRoundCheck, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorCard, Sk } from "@/components/app-shell";
import { adminErrMsg } from "@/lib/probet";
import { REFERRAL_PORTAL_URL } from "@/lib/portal-host";

function formatDate(value: string | null): string {
  if (!value) return "Not available";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function AdminReferralAccess({ visible }: { visible: boolean }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [credential, setCredential] = useState<ReferralAffiliateCredential | null>(null);
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const accessQuery = useGetAdminReferralPortalAccess({
    query: { refetchInterval: 30_000, refetchOnWindowFocus: true },
  });
  const refreshAccess = () => {
    void queryClient.invalidateQueries({ queryKey: getGetAdminReferralPortalAccessQueryKey() });
  };
  const registerAffiliate = useRegisterReferralAffiliate({
    mutation: {
      onSuccess: (result) => {
        setEmail("");
        setCredential(result);
        setCredentialOpen(true);
        setCopied(false);
        refreshAccess();
      },
    },
  });
  const resetPassword = useResetReferralAffiliatePassword({
    mutation: {
      onSuccess: (result) => {
        setCredential(result);
        setCredentialOpen(true);
        setCopied(false);
        refreshAccess();
      },
    },
  });
  const updateAccess = useUpdateAdminReferralPortalAccess({
    mutation: {
      onSuccess: refreshAccess,
    },
  });

  const approved = (accessQuery.data ?? []).filter((item) => item.status === "approved");
  const revoked = (accessQuery.data ?? []).filter((item) => item.status === "revoked");

  function submitRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    registerAffiliate.mutate({ data: { email: normalizedEmail } });
  }

  function revoke(item: AdminReferralPortalAccess) {
    if (!window.confirm(`Revoke affiliate portal access for ${item.email}? Their affiliate password will stop working.`)) return;
    updateAccess.mutate({
      accountId: item.accountId,
      data: { action: "revoke" },
    });
  }

  function generatePassword(item: AdminReferralPortalAccess) {
    if (!window.confirm(`Generate a new affiliate password for ${item.email}? Their current password will stop working.`)) return;
    resetPassword.mutate({ accountId: item.accountId });
  }

  async function copyPassword() {
    if (!credential) return;
    try {
      await navigator.clipboard.writeText(credential.generatedPassword);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function closeCredentialDialog(open: boolean) {
    setCredentialOpen(open);
    if (!open) {
      setCredential(null);
      setCopied(false);
      registerAffiliate.reset();
      resetPassword.reset();
    }
  }

  const mutationError = registerAffiliate.error ?? resetPassword.error ?? updateAccess.error;

  return (
    <>
      <section className={`grid gap-5 ${visible ? "" : "hidden"}`} aria-labelledby="referral-access-heading">
        <div className="glass rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Main-admin controlled</p>
              <h2 id="referral-access-heading" className="mt-1 font-display text-xl font-extrabold">Affiliate registration</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                Register an existing ProBet user by email. Only registered affiliates can sign in to the separate portal.
              </p>
            </div>
            <a href={REFERRAL_PORTAL_URL} target="_blank" rel="noreferrer" data-testid="link-open-referral-portal" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-bold hover:bg-secondary">
              Open affiliate portal <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>

          <form onSubmit={submitRegistration} className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]" data-testid="form-register-affiliate">
            <label className="grid gap-1.5 text-sm font-semibold">
              Existing user email
              <input
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@example.com"
                data-testid="input-affiliate-email"
                className="min-h-11 rounded-xl border border-border bg-background/70 px-3 py-2.5 outline-none focus:border-primary"
              />
            </label>
            <button type="submit" disabled={registerAffiliate.isPending} data-testid="button-register-affiliate" className="btn-blue inline-flex min-h-11 items-center justify-center gap-2 self-end rounded-xl px-5 py-2.5 text-sm font-bold disabled:opacity-60">
              <UserRoundCheck className="h-4 w-4" aria-hidden="true" />
              {registerAffiliate.isPending ? "Registering…" : "Register affiliate"}
            </button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">
            The email must already belong to a ProBet user. A separate affiliate password is generated; only its secure hash is saved.
          </p>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-win/20 bg-win/5 p-4">
              <p className="text-xs text-muted-foreground">Registered affiliates</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-win">{approved.length}</p>
            </div>
            <div className="rounded-2xl border border-border bg-background/30 p-4">
              <p className="text-xs text-muted-foreground">Revoked access</p>
              <p className="mt-1 font-display text-2xl font-extrabold">{revoked.length}</p>
            </div>
          </div>
        </div>

        {accessQuery.isLoading ? <Sk className="h-48" />
          : accessQuery.error ? <ErrorCard message={adminErrMsg(accessQuery.error)} onRetry={() => void accessQuery.refetch()} />
            : (
              <>
                <AccessGroup title="Registered affiliates" empty="No affiliates are registered yet." items={approved} onRevoke={revoke} onGeneratePassword={generatePassword} busy={updateAccess.isPending || resetPassword.isPending} />
                {revoked.length > 0 && <AccessGroup title="Revoked access" empty="" items={revoked} busy={updateAccess.isPending || resetPassword.isPending} />}
              </>
            )}
        {mutationError && <p className="rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss" role="alert">{adminErrMsg(mutationError)}</p>}
      </section>

      <Dialog open={credentialOpen} onOpenChange={closeCredentialDialog}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Affiliate sign-in details</DialogTitle>
            <DialogDescription>
              Copy this generated password and share it with the affiliate. It is shown only now; if it is lost, generate a replacement.
            </DialogDescription>
          </DialogHeader>
          {credential && (
            <div className="grid gap-4">
              <div className="rounded-2xl border border-border bg-background/40 p-4 text-sm">
                <p><span className="text-muted-foreground">Name:</span> {credential.fullName} (@{credential.username})</p>
                <p className="mt-1 break-all"><span className="text-muted-foreground">Email:</span> {credential.email}</p>
              </div>
              <label className="grid gap-2 text-sm font-semibold">
                One-time generated password
                <input readOnly value={credential.generatedPassword} data-testid="input-generated-affiliate-password" className="min-h-12 rounded-xl border border-border bg-background/70 px-3 font-mono text-sm" onFocus={(event) => event.currentTarget.select()} />
              </label>
              <button type="button" onClick={() => void copyPassword()} data-testid="button-copy-affiliate-password" className="btn-blue inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold">
                {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                {copied ? "Copied" : "Copy password"}
              </button>
              <p className="text-xs text-muted-foreground">The database stores only a one-way password hash, not this readable password.</p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AccessGroup({
  title,
  empty,
  items,
  onRevoke,
  onGeneratePassword,
  busy = false,
}: {
  title: string;
  empty: string;
  items: AdminReferralPortalAccess[];
  onRevoke?: (item: AdminReferralPortalAccess) => void;
  onGeneratePassword?: (item: AdminReferralPortalAccess) => void;
  busy?: boolean;
}) {
  return (
    <section className="glass rounded-3xl p-5 sm:p-6">
      <h2 className="font-display text-xl font-extrabold">{title}</h2>
      {items.length === 0 ? (
        <p className="mt-3 rounded-2xl border border-border bg-background/30 p-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="mt-4 grid gap-3">
          {items.map((item) => (
            <article key={item.accountId} className="flex flex-col gap-4 rounded-2xl border border-border bg-background/30 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid={`card-admin-portal-access-${item.accountId}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold">{item.fullName}</h3>
                  {item.status === "approved" ? <UserRoundCheck className="h-4 w-4 text-win" aria-label="Registered" /> : <X className="h-4 w-4 text-muted-foreground" aria-label="Revoked" />}
                  <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${item.status === "approved" ? "border-win/20 bg-win/10 text-win" : "border-border text-muted-foreground"}`}>
                    {item.status === "approved" ? "Active" : "Revoked"}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">@{item.username}</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">{item.email}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Registered {formatDate(item.reviewedAt ?? item.requestedAt)}
                  {item.status === "approved" && !item.hasPortalPassword ? " · Password needs issuing" : ""}
                </p>
              </div>
              {item.status === "approved" ? (
                <div className="flex flex-wrap gap-2">
                  {onGeneratePassword && (
                    <button type="button" onClick={() => onGeneratePassword(item)} disabled={busy} data-testid={`button-reset-affiliate-password-${item.accountId}`} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-primary/30 px-3 py-2 text-sm font-bold text-primary hover:bg-primary/10 disabled:opacity-60">
                      <KeyRound className="h-4 w-4" aria-hidden="true" />Generate password
                    </button>
                  )}
                  {onRevoke && (
                    <button type="button" onClick={() => onRevoke(item)} disabled={busy} data-testid={`button-revoke-portal-access-${item.accountId}`} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-loss/30 px-3 py-2 text-sm font-bold text-loss hover:bg-loss/10 disabled:opacity-60">
                      <X className="h-4 w-4" aria-hidden="true" />Revoke access
                    </button>
                  )}
                </div>
              ) : (
                <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground">No portal access</span>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
