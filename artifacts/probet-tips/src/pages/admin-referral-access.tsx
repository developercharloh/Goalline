import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAdminReferralPortalAccessQueryKey,
  useGetAdminReferralPortalAccess,
  useUpdateAdminReferralPortalAccess,
  type AdminReferralPortalAccess,
} from "@workspace/api-client-react";
import { Check, Clock3, ExternalLink, UserRoundCheck, X } from "lucide-react";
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
  if (!value) return "Not reviewed";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function roleLabel(role: "admin" | "referee"): string {
  return role === "admin" ? "Referral portal admin" : "Referee";
}

export default function AdminReferralAccess({ visible }: { visible: boolean }) {
  const queryClient = useQueryClient();
  const accessQuery = useGetAdminReferralPortalAccess({
    query: { refetchInterval: 30_000, refetchOnWindowFocus: true },
  });
  const updateAccess = useUpdateAdminReferralPortalAccess({
    mutation: {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getGetAdminReferralPortalAccessQueryKey() });
      },
    },
  });
  const pending = (accessQuery.data ?? []).filter((item) => item.status === "pending");
  const pendingKey = useMemo(
    () => pending.map((item) => item.accountId).sort().join("|"),
    [pending],
  );
  const [dismissedKey, setDismissedKey] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const dialogOpen = manualOpen || Boolean(pendingKey && pendingKey !== dismissedKey);

  function setDialogOpen(open: boolean) {
    setManualOpen(open);
    if (!open) setDismissedKey(pendingKey);
  }

  function decide(
    item: AdminReferralPortalAccess,
    action: "approve" | "revoke",
    approvedRole?: "referee" | "admin",
  ) {
    updateAccess.mutate({
      accountId: item.accountId,
      data: { action, ...(approvedRole ? { approvedRole } : {}) },
    });
  }

  const approved = (accessQuery.data ?? []).filter((item) => item.status === "approved");
  const revoked = (accessQuery.data ?? []).filter((item) => item.status === "revoked");

  return (
    <>
      <section className={`grid gap-5 ${visible ? "" : "hidden"}`} aria-labelledby="referral-access-heading">
        <div className="glass rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Separate staff portal</p>
              <h2 id="referral-access-heading" className="mt-1 font-display text-xl font-extrabold">Referral portal access</h2>
              <p className="mt-1 text-sm text-muted-foreground">Approve first-time sign-ins once, then revoke access when needed.</p>
            </div>
            <a href={REFERRAL_PORTAL_URL} target="_blank" rel="noreferrer" data-testid="link-open-referral-portal" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-bold hover:bg-secondary">
              Open portal <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-gold/20 bg-gold/5 p-4">
              <p className="text-xs text-muted-foreground">Waiting for approval</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-gold">{pending.length}</p>
            </div>
            <div className="rounded-2xl border border-win/20 bg-win/5 p-4">
              <p className="text-xs text-muted-foreground">Approved</p>
              <p className="mt-1 font-display text-2xl font-extrabold text-win">{approved.length}</p>
            </div>
            <div className="rounded-2xl border border-border bg-background/30 p-4">
              <p className="text-xs text-muted-foreground">Revoked</p>
              <p className="mt-1 font-display text-2xl font-extrabold">{revoked.length}</p>
            </div>
          </div>
          {pending.length > 0 && (
            <button type="button" onClick={() => setDialogOpen(true)} data-testid="button-review-portal-requests" className="btn-blue mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold">
              <Clock3 className="h-4 w-4" aria-hidden="true" />Review pending requests
            </button>
          )}
        </div>

        {accessQuery.isLoading ? <Sk className="h-48" />
          : accessQuery.error ? <ErrorCard message={adminErrMsg(accessQuery.error)} onRetry={() => void accessQuery.refetch()} />
            : (
              <>
                <AccessGroup title="Pending requests" empty="There are no access requests awaiting approval." items={pending} action="approve" onDecision={decide} busy={updateAccess.isPending} />
                <AccessGroup title="Approved access" empty="No one has been approved for the referral portal yet." items={approved} action="revoke" onDecision={decide} busy={updateAccess.isPending} />
                {revoked.length > 0 && <AccessGroup title="Revoked access" empty="" items={revoked} busy={updateAccess.isPending} />}
              </>
            )}
        {updateAccess.error && <p className="rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss" role="alert">{adminErrMsg(updateAccess.error)}</p>}
      </section>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Referral portal approval request</DialogTitle>
            <DialogDescription>
              A successful first sign-in creates this request. Approval grants ongoing access; choose referee or portal admin.
            </DialogDescription>
          </DialogHeader>
          {pending.length === 0 ? (
            <div className="rounded-xl border border-border bg-background/40 p-4 text-sm text-muted-foreground">There are no pending requests.</div>
          ) : (
            <div className="grid gap-3">
              {pending.map((item) => (
                <article key={item.accountId} className="rounded-2xl border border-border bg-background/30 p-4" data-testid={`card-pending-portal-request-${item.accountId}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate font-bold">{item.fullName}</h3>
                      <p className="text-sm text-muted-foreground">@{item.username} · {roleLabel(item.requestedRole)}</p>
                      <p className="mt-1 break-all text-xs text-muted-foreground">{item.email}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Requested {formatDate(item.requestedAt)}</p>
                    </div>
                    <span className="shrink-0 rounded-full border border-gold/20 bg-gold/10 px-2.5 py-1 text-xs font-bold text-gold">Pending</span>
                  </div>
                  <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={() => decide(item, "approve", "referee")} disabled={updateAccess.isPending} data-testid={`button-approve-referee-portal-request-${item.accountId}`} className="btn-blue inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-60">
                      <Check className="h-4 w-4" aria-hidden="true" />Approve as referee
                    </button>
                    <button type="button" onClick={() => decide(item, "approve", "admin")} disabled={updateAccess.isPending} data-testid={`button-approve-admin-portal-request-${item.accountId}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-primary/30 px-4 py-2 text-sm font-bold text-primary hover:bg-primary/10 disabled:opacity-60">
                      <UserRoundCheck className="h-4 w-4" aria-hidden="true" />Approve as portal admin
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {updateAccess.error && <p className="rounded-xl border border-loss/30 bg-loss/10 p-3 text-sm text-loss" role="alert">{adminErrMsg(updateAccess.error)}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AccessGroup({
  title,
  empty,
  items,
  action,
  onDecision,
  busy = false,
}: {
  title: string;
  empty: string;
  items: AdminReferralPortalAccess[];
  action?: "approve" | "revoke";
  onDecision?: (item: AdminReferralPortalAccess, action: "approve" | "revoke", approvedRole?: "referee" | "admin") => void;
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
                  {item.status === "approved" ? <UserRoundCheck className="h-4 w-4 text-win" aria-label="Approved" /> : item.status === "revoked" ? <X className="h-4 w-4 text-muted-foreground" aria-label="Revoked" /> : <Clock3 className="h-4 w-4 text-gold" aria-label="Pending" />}
                </div>
                <p className="text-sm text-muted-foreground">@{item.username} · {roleLabel(item.requestedRole)}</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">{item.email}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Requested {formatDate(item.requestedAt)}{item.reviewedAt ? ` · Reviewed ${formatDate(item.reviewedAt)}` : ""}
                </p>
              </div>
              {action === "approve" && onDecision ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => onDecision(item, "approve", "referee")} disabled={busy} data-testid={`button-approve-referee-portal-access-${item.accountId}`} className="btn-blue inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-60">
                    <Check className="h-4 w-4" aria-hidden="true" />Approve referee
                  </button>
                  <button type="button" onClick={() => onDecision(item, "approve", "admin")} disabled={busy} data-testid={`button-approve-admin-portal-access-${item.accountId}`} className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-primary/30 px-4 py-2 text-sm font-bold text-primary hover:bg-primary/10 disabled:opacity-60">
                    <UserRoundCheck className="h-4 w-4" aria-hidden="true" />Approve portal admin
                  </button>
                </div>
              ) : action && onDecision ? (
                <button type="button" onClick={() => onDecision(item, action)} disabled={busy} data-testid={`button-${action}-portal-access-${item.accountId}`} className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-60 ${action === "approve" ? "btn-blue" : "border border-loss/30 text-loss hover:bg-loss/10"}`}>
                  <X className="h-4 w-4" />
                  Revoke access
                </button>
              ) : null}
              {!action && <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground">Revoked</span>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
