import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  getGetAdminUserWalletAdjustmentsQueryKey,
  useCreateAdminUserWalletAdjustment,
  useGetAdminUserWalletAdjustments,
  type AdminUser,
} from "@workspace/api-client-react";
import { ArrowDownRight, ArrowUpRight, Wallet } from "lucide-react";
import { ErrorCard, Sk } from "@/components/app-shell";
import { adminErrMsg, fmtDate, money } from "@/lib/probet";

const adjustmentFormSchema = z.object({
  direction: z.enum(["credit", "debit"]),
  amount: z.string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter an amount with up to two decimal places.")
    .refine((value) => Number(value) >= 0.01 && Number(value) <= 10_000_000, "Enter a KES amount from 0.01 to 10,000,000."),
  reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(200, "Keep the reason under 200 characters."),
});

type AdjustmentFormValues = z.infer<typeof adjustmentFormSchema>;

export function AdminUserWalletAdjustmentsPanel({ user }: { user: AdminUser }) {
  const queryClient = useQueryClient();
  const queryKey = getGetAdminUserWalletAdjustmentsQueryKey(user.id);
  const wallet = useGetAdminUserWalletAdjustments(user.id, {
    query: { retry: false, refetchOnWindowFocus: true },
  });
  const createAdjustment = useCreateAdminUserWalletAdjustment();
  const [message, setMessage] = useState("");
  const form = useForm<AdjustmentFormValues>({
    resolver: zodResolver(adjustmentFormSchema as never),
    defaultValues: { direction: "credit", amount: "1", reason: "" },
  });
  const direction = form.watch("direction");

  function submit(values: AdjustmentFormValues) {
    const currentBalance = wallet.data?.balance;
    if (currentBalance === undefined) {
      setMessage("The current wallet balance has not loaded. Try again.");
      return;
    }
    const amount = Number(values.amount);
    if (values.direction === "debit" && amount > currentBalance) {
      form.setError("amount", { message: `Only ${money(currentBalance)} is available to debit.` });
      return;
    }
    const nextBalance = values.direction === "credit"
      ? currentBalance + amount
      : currentBalance - amount;
    const verb = values.direction === "credit" ? "Credit" : "Debit";
    if (!window.confirm(`${verb} ${money(amount)} to ${user.fullName} (@${user.username})? Their wallet will become ${money(nextBalance)}. Reason: ${values.reason.trim()}`)) {
      return;
    }

    setMessage("");
    createAdjustment.mutate({
      id: user.id,
      data: {
        direction: values.direction,
        amount,
        reason: values.reason.trim(),
      },
    }, {
      onSuccess: (result) => {
        queryClient.setQueryData(queryKey, (current: typeof wallet.data | undefined) => current
          ? {
              ...current,
              balance: result.walletBalance,
              adjustments: [result.adjustment, ...current.adjustments].slice(0, 50),
            }
          : current);
        void queryClient.invalidateQueries({ queryKey });
        form.reset({ direction: "credit", amount: "1", reason: "" });
        setMessage(`Wallet updated. New balance: ${money(result.walletBalance)}.`);
      },
      onError: (error) => setMessage(adminErrMsg(error)),
    });
  }

  return (
    <section className="glass rounded-3xl p-5 md:p-6" aria-labelledby="admin-user-wallet-heading" data-testid="section-admin-user-wallet">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-xl border border-primary/30 bg-primary/10"><Wallet className="h-5 w-5 text-primary" /></div>
        <div>
          <h2 id="admin-user-wallet-heading" className="font-display text-xl font-extrabold">User wallet · KES</h2>
          <p className="text-xs text-muted-foreground">Adjusting this balance also adds a wallet activity entry for the user.</p>
        </div>
      </div>

      {wallet.isLoading ? <Sk className="mt-4 h-14" />
        : wallet.error || !wallet.data ? <div className="mt-4"><ErrorCard message={adminErrMsg(wallet.error)} onRetry={() => void wallet.refetch()} /></div>
          : (
            <>
              <div className="mt-4 rounded-2xl border border-border bg-background/35 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current wallet balance</p>
                <p className="mt-1 font-display text-2xl font-extrabold" data-testid="text-admin-user-wallet-balance">{money(wallet.data.balance)}</p>
              </div>

              <form onSubmit={form.handleSubmit(submit)} className="mt-4 grid gap-3" data-testid="form-admin-user-wallet-adjustment">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-sm font-semibold">Adjustment
                    <select {...form.register("direction")} className="rounded-xl border border-border bg-background/70 px-3 py-3" data-testid="select-admin-wallet-adjustment-direction">
                      <option value="credit">Credit wallet</option>
                      <option value="debit">Debit wallet</option>
                    </select>
                  </label>
                  <label className="grid gap-1.5 text-sm font-semibold">Amount in KES
                    <input type="number" inputMode="decimal" min="0.01" max="10000000" step="0.01" {...form.register("amount")} className="rounded-xl border border-border bg-background/70 px-3 py-3" data-testid="input-admin-wallet-adjustment-amount" />
                    {form.formState.errors.amount?.message && <span className="text-xs text-loss" role="alert">{form.formState.errors.amount.message}</span>}
                  </label>
                </div>
                <label className="grid gap-1.5 text-sm font-semibold">Reason
                  <input maxLength={200} {...form.register("reason")} placeholder="Why is this balance changing?" className="rounded-xl border border-border bg-background/70 px-3 py-3" data-testid="input-admin-wallet-adjustment-reason" />
                  {form.formState.errors.reason?.message && <span className="text-xs text-loss" role="alert">{form.formState.errors.reason.message}</span>}
                </label>
                {message && <p className={`text-sm ${createAdjustment.error ? "text-loss" : "text-win"}`} role="status" data-testid="status-admin-user-wallet-adjustment">{message}</p>}
                <button type="submit" disabled={createAdjustment.isPending || !wallet.data} className="btn-blue rounded-xl py-3 font-bold disabled:opacity-60" data-testid="button-submit-admin-user-wallet-adjustment">
                  {createAdjustment.isPending ? "Saving adjustment…" : direction === "credit" ? "Credit user wallet" : "Debit user wallet"}
                </button>
                <p className="text-xs text-muted-foreground">Debits cannot exceed the current balance. Every change records the admin, amount, and reason.</p>
              </form>
            </>
          )}

      <div className="mt-5 border-t border-border pt-4">
        <h3 className="font-bold">Recent admin adjustments</h3>
        {wallet.data?.adjustments.length ? (
          <ul className="mt-2 divide-y divide-border/70" data-testid="list-admin-user-wallet-adjustments">
            {wallet.data.adjustments.map((adjustment) => {
              const credited = adjustment.direction === "credit";
              const Icon = credited ? ArrowUpRight : ArrowDownRight;
              return (
                <li key={adjustment.id} className="flex items-start justify-between gap-3 py-3 first:pt-1">
                  <div className="flex min-w-0 gap-2">
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${credited ? "text-win" : "text-loss"}`} />
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold">{adjustment.reason}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {credited ? "Credit" : "Debit"} by {adjustment.createdByAdminFullName} (@{adjustment.createdByAdminUsername}) · {fmtDate(adjustment.createdAt)}
                      </p>
                    </div>
                  </div>
                  <span className={`shrink-0 text-sm font-bold ${credited ? "text-win" : "text-loss"}`}>{credited ? "+" : "−"}{money(adjustment.amount)}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 rounded-xl bg-background/35 p-3 text-sm text-muted-foreground" data-testid="status-empty-admin-user-wallet-adjustments">No admin wallet adjustments yet.</p>
        )}
      </div>
    </section>
  );
}
