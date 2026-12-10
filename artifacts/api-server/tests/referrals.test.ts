import assert from "node:assert/strict";
import test from "node:test";
import { getReferralCommissionDiamonds } from "../src/lib/referrals.ts";

test("VIP referral commissions match the package schedule", () => {
  assert.equal(getReferralCommissionDiamonds("daily-vip"), 10);
  assert.equal(getReferralCommissionDiamonds("weekly-premium-vip"), 25);
  assert.equal(getReferralCommissionDiamonds("monthly-vip"), 100);
  assert.equal(getReferralCommissionDiamonds("monthly-correct-score-vip"), 100);
});

test("unrecognized packages do not create a commission", () => {
  assert.equal(getReferralCommissionDiamonds("legacy-package"), 0);
});
