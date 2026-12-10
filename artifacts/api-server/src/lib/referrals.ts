import { randomBytes } from "node:crypto";

export const REFERRAL_BONUS_DIAMONDS = 10;

const referralCommissionByPackage: Readonly<Record<string, number>> = {
  "daily-vip": 10,
  "weekly-premium-vip": 25,
  "monthly-vip": 100,
  "monthly-correct-score-vip": 100,
};

export function getReferralCommissionDiamonds(packageId: string): number {
  return referralCommissionByPackage[packageId] ?? 0;
}

export function createReferralCode(): string {
  return randomBytes(8).toString("hex").toUpperCase();
}
