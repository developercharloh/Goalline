import assert from "node:assert/strict";
import test from "node:test";
import { CreateAdminUserWalletAdjustmentBody } from "../../../lib/api-zod/src/generated/api.ts";
import { calculateWalletAdjustmentBalance, MAX_WALLET_BALANCE_CENTS } from "../src/lib/user-wallet-adjustments.ts";

test("admin wallet adjustment input accepts a reasoned KES credit or debit", () => {
  assert.equal(CreateAdminUserWalletAdjustmentBody.safeParse({
    direction: "credit",
    amount: 40.5,
    reason: "Support correction",
  }).success, true);
  assert.equal(CreateAdminUserWalletAdjustmentBody.safeParse({
    direction: "debit",
    amount: 1,
    reason: "Duplicate credit",
  }).success, true);
});

test("admin wallet adjustment input rejects unsupported directions and invalid values", () => {
  assert.equal(CreateAdminUserWalletAdjustmentBody.safeParse({
    direction: "transfer",
    amount: 40,
    reason: "Support correction",
  }).success, false);
  assert.equal(CreateAdminUserWalletAdjustmentBody.safeParse({
    direction: "credit",
    amount: 0,
    reason: "X",
  }).success, false);
});

test("wallet credits and debits preserve a nonnegative balance", () => {
  assert.deepEqual(calculateWalletAdjustmentBalance(5000, "credit", 250), {
    kind: "updated",
    balanceCents: 5250,
  });
  assert.deepEqual(calculateWalletAdjustmentBalance(5000, "debit", 250), {
    kind: "updated",
    balanceCents: 4750,
  });
  assert.deepEqual(calculateWalletAdjustmentBalance(100, "debit", 101), {
    kind: "insufficient",
    balanceCents: 100,
  });
});

test("wallet credits reject values above PostgreSQL integer capacity", () => {
  assert.deepEqual(calculateWalletAdjustmentBalance(MAX_WALLET_BALANCE_CENTS, "credit", 1), {
    kind: "overflow",
  });
});
