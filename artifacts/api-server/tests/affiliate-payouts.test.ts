import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateAffiliatePayoutBalances,
  normalizeMpesaNumber,
} from "../src/lib/affiliate-payouts.ts";

test("M-Pesa numbers normalize common Kenyan formats", () => {
  assert.equal(normalizeMpesaNumber("0712 345 678"), "254712345678");
  assert.equal(normalizeMpesaNumber("+254 112-345-678"), "254112345678");
  assert.equal(normalizeMpesaNumber("254712345678"), "254712345678");
});

test("invalid M-Pesa numbers are rejected", () => {
  assert.equal(normalizeMpesaNumber("071234"), null);
  assert.equal(normalizeMpesaNumber("+255712345678"), null);
  assert.equal(normalizeMpesaNumber("254912345678"), null);
});

test("pending and approved requests reserve commission balance until rejection or payment", () => {
  assert.deepEqual(
    calculateAffiliatePayoutBalances(200, [
      { amountDiamonds: 50, status: "pending" },
      { amountDiamonds: 25, status: "approved" },
      { amountDiamonds: 40, status: "paid" },
      { amountDiamonds: 20, status: "rejected" },
    ]),
    {
      totalEarnedDiamonds: 200,
      manualAdjustmentDiamonds: 0,
      pendingDiamonds: 75,
      paidDiamonds: 40,
      availableDiamonds: 85,
    },
  );
});

test("available commission balance never becomes negative", () => {
  assert.equal(
    calculateAffiliatePayoutBalances(10, [{ amountDiamonds: 12, status: "paid" }]).availableDiamonds,
    0,
  );
});

test("manual credits and debits change payout availability without changing earned commissions", () => {
  assert.deepEqual(
    calculateAffiliatePayoutBalances(
      200,
      [
        { amountDiamonds: 50, status: "pending" },
        { amountDiamonds: 40, status: "paid" },
      ],
      [
        { amountDiamonds: 100, direction: "credit" },
        { amountDiamonds: 20, direction: "debit" },
      ],
    ),
    {
      totalEarnedDiamonds: 200,
      manualAdjustmentDiamonds: 80,
      pendingDiamonds: 50,
      paidDiamonds: 40,
      availableDiamonds: 190,
    },
  );
});

test("debit history cannot make the displayed payout balance negative", () => {
  assert.equal(
    calculateAffiliatePayoutBalances(0, [], [{ amountDiamonds: 25, direction: "debit" }]).availableDiamonds,
    0,
  );
});
