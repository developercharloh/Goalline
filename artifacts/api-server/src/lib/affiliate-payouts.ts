export type AffiliatePayoutStatus = "pending" | "approved" | "paid" | "rejected";

export interface AffiliatePayoutBalanceRow {
  amountDiamonds: number;
  status: AffiliatePayoutStatus;
}

export interface AffiliatePayoutAdjustmentRow {
  amountDiamonds: number;
  direction: "credit" | "debit";
}

export function normalizeMpesaNumber(value: string): string | null {
  const compact = value.trim().replace(/[\s()-]/g, "");
  const international = compact.startsWith("+") ? compact.slice(1) : compact;
  const normalized = international.startsWith("0")
    ? `254${international.slice(1)}`
    : international;

  return /^254[17]\d{8}$/.test(normalized) ? normalized : null;
}

export function calculateAffiliatePayoutBalances(
  totalEarnedDiamonds: number,
  requests: AffiliatePayoutBalanceRow[],
  adjustments: AffiliatePayoutAdjustmentRow[] = [],
) {
  const manualAdjustmentDiamonds = adjustments.reduce(
    (total, adjustment) => total + (adjustment.direction === "credit" ? adjustment.amountDiamonds : -adjustment.amountDiamonds),
    0,
  );
  const pendingDiamonds = requests.reduce(
    (total, request) => total + (request.status === "pending" || request.status === "approved" ? request.amountDiamonds : 0),
    0,
  );
  const paidDiamonds = requests.reduce(
    (total, request) => total + (request.status === "paid" ? request.amountDiamonds : 0),
    0,
  );

  return {
    totalEarnedDiamonds,
    manualAdjustmentDiamonds,
    pendingDiamonds,
    paidDiamonds,
    availableDiamonds: Math.max(0, totalEarnedDiamonds + manualAdjustmentDiamonds - pendingDiamonds - paidDiamonds),
  };
}
