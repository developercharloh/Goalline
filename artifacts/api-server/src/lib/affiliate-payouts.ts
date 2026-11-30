export type AffiliatePayoutStatus = "pending" | "approved" | "paid" | "rejected";

export interface AffiliatePayoutBalanceRow {
  amountDiamonds: number;
  status: AffiliatePayoutStatus;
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
) {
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
    pendingDiamonds,
    paidDiamonds,
    availableDiamonds: Math.max(0, totalEarnedDiamonds - pendingDiamonds - paidDiamonds),
  };
}
