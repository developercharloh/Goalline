import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  getGetAdminAffiliatePayoutOverviewQueryKey,
  useCreateAdminAffiliatePayoutAdjustment,
  useGetAdminAffiliatePayoutOverview,
  useReviewAffiliatePayoutRequest,
  type AdminAffiliateCommissionSummary,
  type AdminAffiliatePayoutRequest,
} from "@workspace/api-client-react";
import { BadgeCheck, Clock3, Gem, Wallet, X } from "lucide-react";
import { ErrorCard, Sk } from "@/components/app-shell";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { adminErrMsg } from "@/lib/probet";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function payoutStatusLabel(status: AdminAffiliatePayoutRequest["status"]) {
  if (status === "approved") return "Approved · awaiting payment";
  if (status === "paid") return "Paid";
  if (status === "rejected") return "Rejected";
  return "Pending review";
}

function BalanceCard({ label, amount, icon: Icon }: { label: string; amount: number; icon: typeof Gem }) {
  return (
    <div className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`text-affiliate-admin-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground"><span>{label}</span><Icon className="h-4 w-4 text-primary" aria-hidden="true" /></div>
      <p className="mt-2 font-display text-2xl font-extrabold tabular-nums">{amount.toLocaleString()} 💎</p>
    </div>
  );
}

const adjustmentFormSchema = z.object({
  direction: z.enum(["credit", "debit"]),
  amountDiamonds: z.number().int().min(1, "Enter at least 1 Diamond.").max(1_000_000, "The maximum adjustment is 1,000,000 Diamonds."),
  reason: z.string().trim().min(3, "Enter a reason of at least 3 characters.").max(200, "Keep the reason to 200 characters or fewer."),
});

type AdjustmentFormValues = z.infer<typeof adjustmentFormSchema>;

export default function AdminAffiliateCommissions({ visible }: { visible: boolean }) {
  const queryClient = useQueryClient();
  const [selectedPayout, setSelectedPayout] = useState<AdminAffiliatePayoutRequest | null>(null);
  const [selectedAffiliate, setSelectedAffiliate] = useState<AdminAffiliateCommissionSummary | null>(null);
  const [paymentReference, setPaymentReference] = useState("");
  const [formError, setFormError] = useState("");
  const [adjustmentMessage, setAdjustmentMessage] = useState("");
  const adjustmentForm = useForm<AdjustmentFormValues>({
    resolver: zodResolver(adjustmentFormSchema as never) as Resolver<AdjustmentFormValues>,
    defaultValues: { direction: "credit", amountDiamonds: 1, reason: "" },
  });
  const overviewQuery = useGetAdminAffiliatePayoutOverview({
    query: {
      enabled: visible,
      queryKey: getGetAdminAffiliatePayoutOverviewQueryKey(),
      refetchInterval: visible ? 30_000 : false,
      refetchOnWindowFocus: true,
    },
  });
  const review = useReviewAffiliatePayoutRequest({
    mutation: {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getGetAdminAffiliatePayoutOverviewQueryKey() });
        setSelectedPayout(null);
        setPaymentReference("");
        setFormError("");
      },
    },
  });
  const adjustment = useCreateAdminAffiliatePayoutAdjustment({
    mutation: {
      onSuccess: (saved) => {
        setAdjustmentMessage(`${saved.direction === "credit" ? "Credited" : "Debited"} ${saved.amountDiamonds} Diamonds for @${saved.username}.`);
        setSelectedAffiliate(null);
        adjustmentForm.reset({ direction: "credit", amountDiamonds: 1, reason: "" });
        void queryClient.invalidateQueries({ queryKey: getGetAdminAffiliatePayoutOverviewQueryKey() });
      },
    },
  });

  function runReview(request: AdminAffiliatePayoutRequest, action: "approve" | "reject") {
    if (action === "reject" && !window.confirm(`Reject the ${request.amountDiamonds} Diamond payout for ${request.fullName}? The Diamonds will return to their available balance.`)) return;
    if (action === "approve" && !window.confirm(`Approve ${request.amountDiamonds} Diamonds (KES ${request.amountDiamonds}) to ${request.mpesaName} at ${request.mpesaPhone}? Send the M-Pesa payment separately after approval.`)) return;
    review.mutate({ payoutId: request.id, data: { action } });
  }

  function markPaid() {
    if (!selectedPayout) return;
    const reference = paymentReference.trim();
    if (reference.length < 3 || reference.length > 80) {
      setFormError("Enter the M-Pesa transaction reference (3–80 characters).");
      return;
    }
    review.mutate({
      payoutId: selectedPayout.id,
      data: { action: "mark_paid", paymentReference: reference },
    });
  }

  function openPaymentDialog(request: AdminAffiliatePayoutRequest) {
    setSelectedPayout(request);
    setPaymentReference("");
    setFormError("");
  }

  function openPaymentDialogClose() {
    setSelectedPayout(null);
    setPaymentReference("");
    setFormError("");
  }

  function openAdjustmentDialog(affiliate: AdminAffiliateCommissionSummary) {
    adjustment.reset();
    setSelectedAffiliate(affiliate);
    adjustmentForm.reset({ direction: "credit", amountDiamonds: 1, reason: "" });
  }

  function submitAdjustment(values: AdjustmentFormValues) {
    if (!selectedAffiliate) return;
    if (values.direction === "debit" && values.amountDiamonds > selectedAffiliate.availableDiamonds) {
      adjustmentForm.setError("amountDiamonds", {
        message: `Only ${selectedAffiliate.availableDiamonds} unreserved Diamonds are available to debit.`,
      });
      return;
    }
    const action = values.direction === "credit" ? "Credit" : "Debit";
    const balanceChange = values.direction === "credit"
      ? selectedAffiliate.availableDiamonds + values.amountDiamonds
      : selectedAffiliate.availableDiamonds - values.amountDiamonds;
    if (!window.confirm(`${action} ${values.amountDiamonds} payout Diamonds for ${selectedAffiliate.fullName} (@${selectedAffiliate.username})? The available balance will become ${balanceChange}. This does not change their regular ProBet wallet or earned commissions.`)) return;
    setAdjustmentMessage("");
    adjustment.mutate({
      accountId: selectedAffiliate.accountId,
      data: values,
    });
  }

  if (!visible) return null;
  if (overviewQuery.isLoading) return <Sk className="h-96" />;
  if (overviewQuery.error) {
    return <ErrorCard message={adminErrMsg(overviewQuery.error)} onRetry={() => void overviewQuery.refetch()} />;
  }
  const overview = overviewQuery.data;
  if (!overview) return null;

  const pendingRequests = overview.requests.filter((request) => request.status === "pending" || request.status === "approved");
  const completedRequests = overview.requests.filter((request) => request.status === "paid" || request.status === "rejected");
  const adjustmentsByAccount = new Map<string, typeof overview.adjustments>();
  for (const row of overview.adjustments) {
    const rows = adjustmentsByAccount.get(row.accountId) ?? [];
    rows.push(row);
    adjustmentsByAccount.set(row.accountId, rows);
  }

  return (
    <>
      <section className="grid gap-5" aria-labelledby="affiliate-commissions-heading" data-testid="section-admin-affiliate-commissions">
        <div className="glass rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Earnings and cash-outs</p>
              <h2 id="affiliate-commissions-heading" className="mt-1 font-display text-xl font-extrabold">Affiliate commissions</h2>
              <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
                Review commissions for every registered partner. Approve a request, send M-Pesa separately, then record the transaction reference as paid.
              </p>
            </div>
            <span className="rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-bold text-primary" data-testid="text-affiliate-count">
              {overview.totals.activeAffiliateCount} active / {overview.totals.affiliateCount} registered
            </span>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <BalanceCard label="Active affiliates" amount={overview.totals.activeAffiliateCount} icon={BadgeCheck} />
            <BalanceCard label="Total earned" amount={overview.totals.totalEarnedDiamonds} icon={Gem} />
            <BalanceCard label="Net manual adjustments" amount={overview.totals.manualAdjustmentDiamonds} icon={Gem} />
            <BalanceCard label="Available" amount={overview.totals.availableDiamonds} icon={Wallet} />
            <BalanceCard label="Pending / approved" amount={overview.totals.pendingDiamonds} icon={Clock3} />
            <BalanceCard label="Paid out" amount={overview.totals.paidDiamonds} icon={BadgeCheck} />
          </div>
        </div>

        <div className="glass rounded-3xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-extrabold">Commission balances by affiliate</h3>
              <p className="mt-1 text-sm text-muted-foreground">Balances include eligible commissions and audited manual adjustments. Adjustments do not change the affiliate’s regular ProBet wallet or commission total.</p>
            </div>
            <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">{overview.affiliates.length} affiliates</span>
          </div>
          {adjustmentMessage && <p className="mt-4 rounded-xl border border-win/20 bg-win/5 p-3 text-sm text-win" role="status" data-testid="status-affiliate-adjustment-success">{adjustmentMessage}</p>}
          {adjustment.error && <p className="mt-4 rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss" role="alert" data-testid="status-affiliate-adjustment-error">{adminErrMsg(adjustment.error)}</p>}
          {overview.affiliates.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-border bg-background/30 p-4 text-sm text-muted-foreground">No affiliate partners are registered yet.</p>
          ) : (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {overview.affiliates.map((affiliate) => {
                const affiliateAdjustments = adjustmentsByAccount.get(affiliate.accountId) ?? [];
                return (
                  <article key={affiliate.accountId} className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`card-affiliate-commission-${affiliate.accountId}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="truncate font-bold">{affiliate.fullName}</h4>
                        <p className="text-sm text-muted-foreground">@{affiliate.username} · {affiliate.email}</p>
                      </div>
                      <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${affiliate.status === "approved" ? "border-win/20 bg-win/10 text-win" : "border-border text-muted-foreground"}`}>
                        {affiliate.status === "approved" ? "Active" : "Revoked"}
                      </span>
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground">{affiliate.referralCount.toLocaleString()} referred sign-ups</p>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      <p>Total: <strong>{affiliate.totalEarnedDiamonds.toLocaleString()} 💎</strong></p>
                      <p>Net adjustments: <strong>{affiliate.manualAdjustmentDiamonds > 0 ? "+" : ""}{affiliate.manualAdjustmentDiamonds.toLocaleString()} 💎</strong></p>
                      <p>Available: <strong className="text-gold">{affiliate.availableDiamonds.toLocaleString()} 💎</strong></p>
                      <p>Pending: <strong>{affiliate.pendingDiamonds.toLocaleString()} 💎</strong></p>
                      <p>Paid: <strong>{affiliate.paidDiamonds.toLocaleString()} 💎</strong></p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openAdjustmentDialog(affiliate)}
                      className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-primary/30 px-3 py-2 text-sm font-bold text-primary hover:bg-primary/10"
                      data-testid={`button-adjust-affiliate-${affiliate.accountId}`}
                    >
                      <Gem className="h-4 w-4" aria-hidden="true" />Adjust payout Diamonds
                    </button>
                    {affiliateAdjustments.length > 0 && (
                      <details className="mt-3 rounded-xl border border-border bg-background/20 p-3">
                        <summary className="cursor-pointer text-sm font-semibold">Adjustment history ({affiliateAdjustments.length})</summary>
                        <ul className="mt-2 grid gap-2">
                          {affiliateAdjustments.slice(0, 10).map((entry) => (
                            <li key={entry.id} className="text-xs text-muted-foreground" data-testid={`row-admin-affiliate-adjustment-${entry.id}`}>
                              <strong className={entry.direction === "credit" ? "text-win" : "text-loss"}>
                                {entry.direction === "credit" ? "+" : "−"}{entry.amountDiamonds.toLocaleString()} 💎
                              </strong>
                              {" · "}{entry.reason} · {formatDate(entry.createdAt)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <div className="glass rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-extrabold">Payout requests</h3>
              <p className="mt-1 text-sm text-muted-foreground">Pending and approved amounts stay reserved until rejected or paid.</p>
            </div>
            <span className="rounded-full border border-gold/20 bg-gold/10 px-3 py-1 text-xs font-bold text-gold">{pendingRequests.length} awaiting action</span>
          </div>
          {pendingRequests.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-border bg-background/30 p-4 text-sm text-muted-foreground">There are no payout requests waiting for action.</p>
          ) : (
            <div className="mt-4 grid gap-3">
              {pendingRequests.map((request) => (
                <PayoutRequestCard
                  key={request.id}
                  request={request}
                  busy={review.isPending}
                  onApprove={() => runReview(request, "approve")}
                  onReject={() => runReview(request, "reject")}
                  onMarkPaid={() => openPaymentDialog(request)}
                />
              ))}
            </div>
          )}
          {completedRequests.length > 0 && (
            <details className="mt-5 rounded-2xl border border-border bg-background/20 p-4">
              <summary className="cursor-pointer font-bold">Completed requests ({completedRequests.length})</summary>
              <div className="mt-3 grid gap-3">
                {completedRequests.map((request) => (
                  <PayoutRequestCard key={request.id} request={request} />
                ))}
              </div>
            </details>
          )}
          {review.error && <p className="mt-4 rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss" role="alert" data-testid="status-admin-payout-error">{adminErrMsg(review.error)}</p>}
        </div>
      </section>

      <Dialog open={Boolean(selectedPayout)} onOpenChange={(open) => { if (!open) openPaymentDialogClose(); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Record M-Pesa payout</DialogTitle>
            <DialogDescription>
              After you send the approved amount through M-Pesa, enter the transaction reference to mark it as paid.
            </DialogDescription>
          </DialogHeader>
          {selectedPayout && (
            <div className="grid gap-4">
              <div className="rounded-xl border border-border bg-background/40 p-3 text-sm">
                <p><strong>{selectedPayout.amountDiamonds.toLocaleString()} 💎 · KES {selectedPayout.amountDiamonds.toLocaleString()}</strong> to {selectedPayout.mpesaName}</p>
                <p className="text-muted-foreground">{selectedPayout.mpesaPhone} · @{selectedPayout.username}</p>
              </div>
              <label className="grid gap-2 text-sm font-semibold">
                M-Pesa transaction reference
                <Input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} minLength={3} maxLength={80} autoComplete="off" data-testid="input-admin-payout-reference" />
              </label>
              {formError && <p className="text-sm text-loss" role="alert" data-testid="status-admin-payout-reference-error">{formError}</p>}
              {review.error && <p className="text-sm text-loss" role="alert" data-testid="status-admin-payout-save-error">{adminErrMsg(review.error)}</p>}
              <button type="button" onClick={markPaid} disabled={review.isPending} className="btn-blue min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60" data-testid="button-mark-affiliate-payout-paid">
                {review.isPending ? "Saving…" : "Confirm paid"}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(selectedAffiliate)} onOpenChange={(open) => { if (!open) setSelectedAffiliate(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Adjust affiliate payout Diamonds</DialogTitle>
            <DialogDescription>
              {selectedAffiliate
                ? `${selectedAffiliate.fullName} (@${selectedAffiliate.username}) · ${selectedAffiliate.availableDiamonds.toLocaleString()} unreserved Diamonds available.`
                : "Add or remove Diamonds from the affiliate payout balance."}
              {" "}This does not change commission earnings or the regular ProBet wallet.
            </DialogDescription>
          </DialogHeader>
          {selectedAffiliate && (
            <Form {...adjustmentForm}>
              <form onSubmit={adjustmentForm.handleSubmit(submitAdjustment)} className="grid gap-4" data-testid="form-admin-affiliate-adjustment">
                <FormField control={adjustmentForm.control} name="direction" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Adjustment</FormLabel>
                    <FormControl>
                      <select
                        {...field}
                        className="min-h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
                        data-testid="select-affiliate-adjustment-direction"
                      >
                        <option value="credit">Credit — add Diamonds</option>
                        <option value="debit">Debit — remove Diamonds</option>
                      </select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={adjustmentForm.control} name="amountDiamonds" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Whole Diamonds</FormLabel>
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
                        max={1_000_000}
                        step={1}
                        data-testid="input-affiliate-adjustment-diamonds"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={adjustmentForm.control} name="reason" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Reason (required)</FormLabel>
                    <FormControl>
                      <Textarea {...field} maxLength={200} rows={3} placeholder="For example: test payout flow" data-testid="input-affiliate-adjustment-reason" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                {adjustment.error && <p className="text-sm text-loss" role="alert" data-testid="status-affiliate-adjustment-dialog-error">{adminErrMsg(adjustment.error)}</p>}
                <button type="submit" disabled={adjustment.isPending} className="btn-blue min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60" data-testid="button-submit-affiliate-adjustment">
                  {adjustment.isPending ? "Saving…" : "Save adjustment"}
                </button>
              </form>
            </Form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PayoutRequestCard({
  request,
  busy = false,
  onApprove,
  onReject,
  onMarkPaid,
}: {
  request: AdminAffiliatePayoutRequest;
  busy?: boolean;
  onApprove?: () => void;
  onReject?: () => void;
  onMarkPaid?: () => void;
}) {
  return (
    <article className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`card-admin-payout-${request.id}`}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-bold">{request.amountDiamonds.toLocaleString()} 💎 · KES {request.amountDiamonds.toLocaleString()} payout</h4>
            <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${request.status === "paid" ? "border-win/20 bg-win/10 text-win" : request.status === "rejected" ? "border-loss/20 bg-loss/10 text-loss" : "border-gold/20 bg-gold/10 text-gold"}`}>
              {payoutStatusLabel(request.status)}
            </span>
          </div>
          <p className="mt-1 text-sm">{request.fullName} · @{request.username} · {request.email}</p>
          <p className="text-sm text-muted-foreground">M-Pesa name: {request.mpesaName} · Number: {request.mpesaPhone}</p>
          <p className="mt-1 text-xs text-muted-foreground">Requested {formatDate(request.requestedAt)}</p>
          {request.paymentReference && <p className="mt-1 text-xs text-muted-foreground">M-Pesa reference: {request.paymentReference}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {request.status === "pending" && (
            <>
              <button type="button" onClick={onApprove} disabled={busy} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-win/30 px-3 py-2 text-sm font-bold text-win hover:bg-win/10 disabled:opacity-60" data-testid={`button-approve-payout-${request.id}`}>
                <BadgeCheck className="h-4 w-4" aria-hidden="true" />Approve
              </button>
              <button type="button" onClick={onReject} disabled={busy} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-loss/30 px-3 py-2 text-sm font-bold text-loss hover:bg-loss/10 disabled:opacity-60" data-testid={`button-reject-payout-${request.id}`}>
                <X className="h-4 w-4" aria-hidden="true" />Reject
              </button>
            </>
          )}
          {request.status === "approved" && (
            <button type="button" onClick={onMarkPaid} disabled={busy} className="btn-blue min-h-10 rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-60" data-testid={`button-record-payout-${request.id}`}>
              Record M-Pesa payment
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
