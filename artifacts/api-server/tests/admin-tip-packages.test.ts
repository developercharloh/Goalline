import assert from "node:assert/strict";
import test from "node:test";
import { UpdateAdminTipPackageBody } from "../../../lib/api-zod/src/generated/api.ts";

test("admin can save a VIP package with no matches", () => {
  const result = UpdateAdminTipPackageBody.safeParse({
    totalOdds: 1,
    stakeLevel: "medium",
    matches: [],
  });

  assert.equal(result.success, true);
});
