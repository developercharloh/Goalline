import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  getGetAuthMeQueryKey,
  getGetReferralPortalDashboardQueryKey,
  useCreateAffiliatePayoutRequest,
  useGetReferralPortalDashboard,
  type AffiliatePayoutHistoryItem,
  type ReferralPortalDashboard,
} from "@workspace/api-client-react";
import { ArrowUpRight, CheckCircle2, CircleCheck, Clock3, Copy, Gem, ShieldCheck, Users, Wallet } from "lucide-react";
import { AppShell, ErrorCard, PageHeader, Sk } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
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

const payoutFormSchema = z.object({
  mpesaPhone: z.string().trim()
    .regex(/^(?:\+?254|0)[17]\d(?:[ -]?\d){7}$/, "Use a valid Kenyan M-Pesa number, such as 07XX XXX XXX."),
  mpesaName: z.string().trim().min(2, "Enter the name registered with M-Pesa.").max(100),
  amountDiamonds: z.number().int().min(1, "Enter at least 1 Diamond."),
});

type PayoutFormValues = z.infer<typeof payoutFormSchema>;

function payoutStatusLabel(status: AffiliatePayoutHistoryItem["status"]) {
  if (status === "approved") return "Approved · awaiting payment";
  if (status === "paid") return "Paid";
  if (status === "rejected") return "Rejected";
  return "Pending admin review";
}

function AffiliatePayoutWallet({ data }: { data: ReferralPortalDashboard }) {
  const queryClient = useQueryClient();
  const [formMessage, setFormMessage] = useState("");
  const form = useForm<PayoutFormValues>({
    resolver: zodResolver(payoutFormSchema as never) as Resolver<PayoutFormValues>,
    defaultValues: { mpesaPhone: "", mpesaName: "", amountDiamonds: 1 },
  });
  const requestPayout = useCreateAffiliatePayoutRequest({
    mutation: {
      onSuccess: () => {
        setFormMessage("Payout request submitted. Diamonds are reserved while the admin reviews it.");
        const current = form.getValues();
        form.reset({ ...current, amountDiamonds: 1 });
        void queryClient.invalidateQueries({ queryKey: getGetReferralPortalDashboardQueryKey() });
      },
    },
  });
  function submit(values: PayoutFormValues) {
    setFormMessage("");
    requestPayout.mutate({ data: values }, {
      onError: (error: unknown) => setFormMessage(errMsg(error)),
    });
  }

  const wallet = data.payoutWallet;

  return (
    <section className="glass rounded-3xl p-5 sm:p-6" aria-labelledby="affiliate-wallet-heading" data-testid="section-affiliate-payout-wallet">
      <div className="flex items-start gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gold/10 text-gold"><Gem className="h-5 w-5" aria-hidden="true" /></div>
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-gold">Affiliate wallet</p>
          <h2 id="affiliate-wallet-heading" className="mt-1 font-display text-xl font-extrabold">Request an M-Pesa payout</h2>
          <p className="mt-2 text-sm text-muted-foreground">New affiliate commissions build this separate payout balance. Admin balance changes appear separately in history. One Diamond equals KES 1. Older commissions already credited to your regular ProBet wallet are not counted again.</p>
        </div>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Affiliate wallet balances">
        <WalletAmount label="Available" amount={wallet.availableDiamonds} icon={Wallet} />
        <WalletAmount label="Pending / approved" amount={wallet.pendingDiamonds} icon={Clock3} />
        <WalletAmount label="Paid out" amount={wallet.paidDiamonds} icon={CircleCheck} />
        <WalletAmount label="Total earned" amount={wallet.totalEarnedDiamonds} icon={Gem} />
        <WalletAmount label="Manual adjustments" amount={wallet.manualAdjustmentDiamonds} icon={Gem} />
      </div>

      {data.payoutAdjustments.length > 0 && (
        <details className="mt-4 rounded-2xl border border-border bg-background/20 p-4" data-testid="details-affiliate-manual-adjustments">
          <summary className="cursor-pointer font-bold">Manual balance history ({data.payoutAdjustments.length})</summary>
          <ul className="mt-3 grid gap-2">
            {data.payoutAdjustments.map((entry) => (
              <li key={entry.id} className="text-sm text-muted-foreground" data-testid={`row-affiliate-manual-adjustment-${entry.id}`}>
                <strong className={entry.direction === "credit" ? "text-win" : "text-loss"}>
                  {entry.direction === "credit" ? "+" : "−"}{entry.amountDiamonds.toLocaleString()} 💎
                </strong>
                {" · "}{entry.reason} · {formatDate(entry.createdAt)}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-2xl border border-border bg-background/30 p-4 sm:p-5">
          <h3 className="font-bold">Request payout</h3>
          <p className="mt-1 text-sm text-muted-foreground">Enter the M-Pesa number and account name that should receive the money. Requests must be for whole Diamonds and cannot exceed your available balance.</p>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(submit)} className="mt-4 grid gap-4" data-testid="form-affiliate-payout">
              <FormField control={form.control} name="mpesaPhone" render={({ field }) => (
                <FormItem>
                  <FormLabel>M-Pesa number</FormLabel>
                  <FormControl><Input {...field} type="tel" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" data-testid="input-affiliate-mpesa-phone" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="mpesaName" render={({ field }) => (
                <FormItem>
                  <FormLabel>Name registered with M-Pesa</FormLabel>
                  <FormControl><Input {...field} autoComplete="name" maxLength={100} placeholder="Full M-Pesa account name" data-testid="input-affiliate-mpesa-name" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="amountDiamonds" render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount in Diamonds</FormLabel>
                  <FormControl>
                    <Input
                      ref={field.ref}
                      name={field.name}
                      onBlur={field.onBlur}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value === "" ? 0 : Number(event.target.value))}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={wallet.availableDiamonds}
                      step={1}
                      data-testid="input-affiliate-payout-diamonds"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              {formMessage && <p className={`rounded-xl border p-3 text-sm ${requestPayout.error ? "border-loss/30 bg-loss/10 text-loss" : "border-win/20 bg-win/5 text-win"}`} role="status" data-testid="status-affiliate-payout-request">{formMessage}</p>}
              <Button type="submit" disabled={requestPayout.isPending || wallet.availableDiamonds < 1} className="btn-blue min-h-11 rounded-xl font-bold" data-testid="button-request-affiliate-payout">
                {requestPayout.isPending ? "Submitting…" : wallet.availableDiamonds < 1 ? "No Diamonds available" : "Request payout"}
              </Button>
            </form>
          </Form>
        </div>

        <div className="rounded-2xl border border-border bg-background/30 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-bold">Payout requests</h3>
            <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">{data.payoutRequests.length}</span>
          </div>
          {data.payoutRequests.length === 0 ? (
            <p className="mt-3 rounded-xl border border-border bg-background/30 p-4 text-sm text-muted-foreground">No payout requests yet.</p>
          ) : (
            <div className="mt-3 grid max-h-[520px] gap-3 overflow-y-auto pr-1">
              {data.payoutRequests.map((request) => (
                <article key={request.id} className="rounded-xl border border-border bg-background/40 p-3" data-testid={`card-affiliate-payout-${request.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold">{request.amountDiamonds.toLocaleString()} 💎 · KES {request.amountDiamonds.toLocaleString()}</p>
                      <p className="text-xs text-muted-foreground">M-Pesa · {request.mpesaPhone} · {request.mpesaName}</p>
                    </div>
                    <span className={`rounded-full border px-2.5 py-1 text-right text-[11px] font-bold ${request.status === "paid" ? "border-win/20 bg-win/10 text-win" : request.status === "rejected" ? "border-loss/20 bg-loss/10 text-loss" : "border-gold/20 bg-gold/10 text-gold"}`}>
                      {payoutStatusLabel(request.status)}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">Requested {formatDate(request.requestedAt)}</p>
                  {request.paymentReference && <p className="mt-1 text-xs text-muted-foreground">M-Pesa reference: {request.paymentReference}</p>}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function WalletAmount({ label, amount, icon: Icon }: { label: string; amount: number; icon: typeof Wallet }) {
  return (
    <div className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`text-affiliate-wallet-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{label}</span><Icon className="h-4 w-4 text-gold" aria-hidden="true" />
      </div>
      <p className="mt-2 font-display text-2xl font-extrabold tabular-nums">{amount.toLocaleString()} 💎</p>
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
              Weekly VIP earns 25 Diamonds. Monthly VIP and Monthly Correct Score each earn 100 after a successful purchase.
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
        <StatCard label="Active VIP" value={data.totals.purchasedCount} icon={CheckCircle2} />
        <StatCard label="Diamonds spent" value={data.totals.diamondsSpent} icon={Wallet} />
        <StatCard label="Diamonds earned" value={data.totals.diamondsEarned} icon={Gem} />
      </section>

      {data.viewerRole !== "admin" && <AffiliatePayoutWallet data={data} />}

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
                    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${referral.packageStatus === "active" ? "border-win/20 bg-win/10 text-win" : "border-border text-muted-foreground"}`}>
                      {referral.packageStatus === "active" ? "Package active" : "Package inactive"}
                    </span>
                    <p className="font-bold">{referral.diamondsSpent} 💎 spent</p>
                    <p className="font-bold text-gold">{referral.diamondsEarned} 💎 commission</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {referral.purchasedPackages.length ? referral.purchasedPackages.map((purchase) => (
                    <span key={`${referral.referralId}-${purchase.packageId}`} className={`rounded-full border px-3 py-1 text-xs font-semibold ${purchase.status === "active" ? "border-win/20 bg-win/10 text-win" : "border-border text-muted-foreground"}`}>
                      {purchase.packageTitle} · {purchase.diamonds} 💎 · {purchase.status === "active" ? "Active until" : "Expired"} {formatDate(purchase.expiresAt)}
                    </span>
                  )) : (
                    <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">No VIP package · Inactive</span>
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
                    <td className="px-3 py-3">
                      {commission.packageTitle}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {commission.legacy ? "previous reward" : commission.payoutEligible ? "payout wallet" : "ProBet wallet"}
                      </span>
                    </td>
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
  const dashboard = useGetReferralPortalDashboard({
    query: {
      refetchInterval: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  useEffect(() => {
    if (dashboard.error && "status" in dashboard.error && dashboard.error.status === 401) {
      void queryClient.invalidateQueries({ queryKey: getGetAuthMeQueryKey() });
    }
  }, [dashboard.error, queryClient]);

  if (dashboard.isLoading) return <AppShell title="Referral portal" referralPortal><Sk className="h-80" /></AppShell>;
  if (dashboard.error) return <AppShell title="Referral portal" referralPortal><ErrorCard message={errMsg(dashboard.error)} onRetry={() => void dashboard.refetch()} /></AppShell>;

  return (
    <AppShell title="Referral portal" referralPortal>
      <PageHeader
        title="Referral Portal"
        subtitle="Share your invite link and track sign-ups, package status and Diamond commissions."
      />
      {dashboard.data && <ApprovedDashboard data={dashboard.data} />}
    </AppShell>
  );
}
