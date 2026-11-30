import assert from "node:assert/strict";
import test from "node:test";
import { databaseErrorCode } from "../src/lib/database-errors.ts";

test("reads PostgreSQL error codes wrapped by Drizzle", () => {
  const postgresError = Object.assign(new Error("duplicate key"), { code: "23505" });
  const drizzleError = Object.assign(new Error("query failed"), { cause: postgresError });

  assert.equal(databaseErrorCode(drizzleError), "23505");
});

test("returns no code when the error chain has no database code", () => {
  assert.equal(databaseErrorCode(new Error("ordinary failure")), undefined);
});

test("does not loop forever on a circular error cause", () => {
  const error = new Error("circular");
  Object.assign(error, { cause: error });

  assert.equal(databaseErrorCode(error), undefined);
});
