import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetReferralPortalAccessQueryKey,
  getGetReferralPortalDashboardQueryKey,
  useGetReferralPortalAccess,
  useGetReferralPortalDashboard,
  useRequestReferralPortalAccess,
  type ReferralPortalDashboard,
} from "@workspace/api-client-react";
import { ArrowUpRight, CheckCircle2, Clock3, Copy, Gem, ShieldCheck, Users, Wallet } from "lucide-react";
import { AppShell, ErrorCard, PageHeader, Sk } from "@/components/app-shell";
import { errMsg } from "@/lib/probet";
import { USER_APP_URL } from "@/lib/portal-host";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function StatCard({ label, value, icon: Icon }: { label: string; value: number; icon: typeof Users }) {
  return (
    <div className="glass rounded-2xl p-4" data-testid={`stat-referral-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>{label}</span>
        <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
      </div>
      <p className="mt-3 font-display text-2xl font-extrabold tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
}

function ApprovedDashboard({ data }: { data: ReferralPortalDashboard }) {
  const [copied, setCopied] = useState(false);
  const inviteLink = useMemo(
    () => `${USER_APP_URL}/sign-up?ref=${encodeURIComponent(data.referralCode)}`,
    [data.referralCode],
  );

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="grid gap-6">
      <section className="glass rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Your invite link</p>
            <h2 className="mt-1 font-display text-xl font-extrabold">Invite friends and earn Diamonds</h2>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Daily VIP earns 10 Diamonds, Weekly VIP earns 25, and Monthly VIP earns 100 after a successful purchase.
            </p>
          </div>
          {data.viewerRole === "admin" && (
            <span className="rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
              Referral portal admin
            </span>
          )}
        </div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input value={inviteLink} readOnly aria-label="Referral signup link" data-testid="input-portal-invite-link" className="min-w-0 flex-1 rounded-xl border border-border bg-background/50 px-3 py-3 text-sm" />
          <button type="button" onClick={() => void copyLink()} data-testid="button-copy-portal-invite" className="btn-blue inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold">
            <Copy className="h-4 w-4" aria-hidden="true" />{copied ? "Copied" : "Copy invite link"}
          </button>
        </div>
        {copied && <p className="mt-2 text-xs text-win" role="status">Invite link copied.</p>}
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Referral totals">
        <StatCard label="Sign-ups" value={data.totals.invitedCount} icon={Users} />
        <StatCard label="Purchased VIP" value={data.totals.purchasedCount} icon={CheckCircle2} />
        <StatCard label="Diamonds spent" value={data.totals.diamondsSpent} icon={Wallet} />
        <StatCard label="Diamonds earned" value={data.totals.diamondsEarned} icon={Gem} />
      </section>

      {data.viewerRole === "admin" && (
        <section className="glass rounded-3xl p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="font-display text-xl font-extrabold">Approved referral team</h2>
          </div>
          {data.referees.length === 0 ? (
            <p className="rounded-2xl border border-border bg-background/30 p-4 text-sm text-muted-foreground">No approved referral team members yet.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {data.referees.map((member) => (
                <article key={member.accountId} className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`card-referee-${member.accountId}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate font-bold">{member.fullName}</h3>
                      <p className="text-sm text-muted-foreground">@{member.username} · {member.requestedRole}</p>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{member.invitedCount} invited</span>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">
                    {member.purchasedCount} purchased · {member.diamondsSpent} Diamonds spent · <strong className="text-gold">{member.diamondsEarned} Diamonds earned</strong>
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="glass rounded-3xl p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Account activity</p>
            <h2 className="mt-1 font-display text-xl font-extrabold">Referred sign-ups</h2>
          </div>
          <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">{data.referrals.length} total</span>
        </div>
        {data.referrals.length === 0 ? (
          <div className="rounded-2xl border border-border bg-background/30 p-6 text-center">
            <Users className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 font-bold">No referrals yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Share your link to see sign-ups and package purchases here.</p>
          </div>
        ) : (
          <div className="grid gap-3">
            {data.referrals.map((referral) => (
              <article key={referral.referralId} className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`card-referral-${referral.referralId}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold">{referral.referredFullName}</h3>
                    <p className="text-sm text-muted-foreground">@{referral.referredUsername} · Joined {formatDate(referral.joinedAt)}</p>
                    {data.viewerRole === "admin" && <p className="mt-1 text-xs text-muted-foreground">Invited by @{referral.referrerUsername}</p>}
                  </div>
                  <div className="text-right text-sm">
                    <p className="font-bold">{referral.diamondsSpent} 💎 spent</p>
                    <p className="font-bold text-gold">{referral.diamondsEarned} 💎 commission</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {referral.purchasedPackages.length ? referral.purchasedPackages.map((purchase) => (
                    <span key={`${referral.referralId}-${purchase.packageId}`} className="rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold">
                      {purchase.packageTitle} · {purchase.diamonds} 💎 · {formatDate(purchase.purchasedAt)}
                    </span>
                  )) : (
                    <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">No VIP package recorded</span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="glass rounded-3xl p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Gem className="h-5 w-5 text-gold" aria-hidden="true" />
          <h2 className="font-display text-xl font-extrabold">Commission history</h2>
        </div>
        {data.commissions.length === 0 ? (
          <p className="rounded-2xl border border-border bg-background/30 p-4 text-sm text-muted-foreground">Commissions appear here after a referred account completes a VIP purchase.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr><th className="px-3 py-3">Date</th><th className="px-3 py-3">Referee</th><th className="px-3 py-3">Package</th><th className="px-3 py-3">Purchase</th><th className="px-3 py-3">Commission</th></tr>
              </thead>
              <tbody>
                {data.commissions.map((commission, index) => (
                  <tr key={`${commission.referralId}-${commission.createdAt}-${index}`} className="border-t border-border/70" data-testid={`row-commission-${index}`}>
                    <td className="px-3 py-3 text-muted-foreground">{formatDate(commission.createdAt)}</td>
                    <td className="px-3 py-3">@{commission.referredUsername}</td>
                    <td className="px-3 py-3">{commission.packageTitle}{commission.legacy && <span className="ml-2 text-xs text-muted-foreground">previous reward</span>}</td>
                    <td className="px-3 py-3">{commission.purchaseDiamonds} 💎</td>
                    <td className="px-3 py-3 font-bold text-gold">{commission.commissionDiamonds} 💎</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <a href={USER_APP_URL} data-testid="link-return-to-app" className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-primary hover:underline">
        Return to ProBet Tips <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </a>
    </div>
  );
}

export default function ReferralPortalPage() {
  const queryClient = useQueryClient();
  const access = useGetReferralPortalAccess({
    query: { refetchInterval: 20_000, refetchOnWindowFocus: true },
  });
  const requestAccess = useRequestReferralPortalAccess();
  const dashboard = useGetReferralPortalDashboard({
    query: {
      enabled: access.data?.status === "approved",
      queryKey: getGetReferralPortalDashboardQueryKey(),
      refetchInterval: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  const [requestedRole, setRequestedRole] = useState<"referee" | "admin">("referee");

  function submitRequest() {
    requestAccess.mutate({ data: { requestedRole } }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getGetReferralPortalAccessQueryKey() });
      },
    });
  }

  if (access.isLoading) return <AppShell title="Referral portal" referralPortal><Sk className="h-80" /></AppShell>;
  if (access.error) return <AppShell title="Referral portal" referralPortal><ErrorCard message={errMsg(access.error)} onRetry={() => void access.refetch()} /></AppShell>;

  return (
    <AppShell title="Referral portal" referralPortal>
      <PageHeader
        title="Referral Portal"
        subtitle="Track referred sign-ups, VIP purchases and Diamond commissions."
      />

      {access.data?.status === "approved" ? (
        dashboard.isLoading ? <Sk className="h-96" />
          : dashboard.error ? <ErrorCard message={errMsg(dashboard.error)} onRetry={() => void dashboard.refetch()} />
            : dashboard.data && <ApprovedDashboard data={dashboard.data} />
      ) : (
        <section className="glass mx-auto max-w-2xl rounded-3xl p-6 sm:p-8">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary">
            {access.data?.status === "pending" ? <Clock3 className="h-7 w-7" /> : <ShieldCheck className="h-7 w-7" />}
          </div>
          <h2 className="mt-4 text-center font-display text-2xl font-extrabold">
            {access.data?.status === "pending" ? "Request under review" : access.data?.status === "revoked" ? "Portal access revoked" : "Apply for portal access"}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-center text-sm leading-relaxed text-muted-foreground">
            {access.data?.status === "pending"
              ? "Your request has been sent to the main administrator. You will be able to use the portal after approval."
              : access.data?.status === "revoked"
                ? "Your previous access was revoked. You may submit a new request for review."
                : "You need an existing ProBet Tips account to apply. The main administrator must approve every request before portal data is available."}
          </p>

          {access.data?.status !== "pending" && (
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => setRequestedRole("referee")} aria-pressed={requestedRole === "referee"} data-testid="button-request-role-referee" className={`rounded-2xl border p-4 text-left transition-colors ${requestedRole === "referee" ? "border-primary bg-primary/10" : "border-border bg-background/30 hover:bg-secondary/50"}`}>
                <span className="block font-bold">Referee</span>
                <span className="mt-1 block text-sm text-muted-foreground">Track people you invite and your Diamond commissions.</span>
              </button>
              <button type="button" onClick={() => setRequestedRole("admin")} aria-pressed={requestedRole === "admin"} data-testid="button-request-role-admin" className={`rounded-2xl border p-4 text-left transition-colors ${requestedRole === "admin" ? "border-primary bg-primary/10" : "border-border bg-background/30 hover:bg-secondary/50"}`}>
                <span className="block font-bold">Portal admin</span>
                <span className="mt-1 block text-sm text-muted-foreground">View referral activity across approved team members.</span>
              </button>
            </div>
          )}

          {requestAccess.error && <p className="mt-4 rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss" role="alert">{errMsg(requestAccess.error)}</p>}
          {access.data?.status !== "pending" && (
            <button type="button" onClick={submitRequest} disabled={requestAccess.isPending} data-testid="button-submit-portal-access" className="btn-blue mt-5 w-full rounded-xl py-3 font-bold disabled:opacity-60">
              {requestAccess.isPending ? "Submitting request…" : access.data?.status === "revoked" ? "Request access again" : "Submit access request"}
            </button>
          )}
        </section>
      )}
    </AppShell>
  );
}
