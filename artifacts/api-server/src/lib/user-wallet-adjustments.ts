export const MAX_WALLET_BALANCE_CENTS = 2_147_483_647;

export type WalletAdjustmentDirection = "credit" | "debit";

export type WalletAdjustmentBalanceResult =
  | { kind: "updated"; balanceCents: number }
  | { kind: "insufficient"; balanceCents: number }
  | { kind: "overflow" };

export function calculateWalletAdjustmentBalance(
  balanceCents: number,
  direction: WalletAdjustmentDirection,
  amountCents: number,
): WalletAdjustmentBalanceResult {
  if (!Number.isSafeInteger(balanceCents) || balanceCents < 0 || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
    return { kind: "overflow" };
  }
  if (direction === "debit" && amountCents > balanceCents) {
    return { kind: "insufficient", balanceCents };
  }
  const nextBalanceCents = direction === "credit"
    ? balanceCents + amountCents
    : balanceCents - amountCents;
  if (!Number.isSafeInteger(nextBalanceCents) || nextBalanceCents > MAX_WALLET_BALANCE_CENTS) {
    return { kind: "overflow" };
  }
  return { kind: "updated", balanceCents: nextBalanceCents };
}
