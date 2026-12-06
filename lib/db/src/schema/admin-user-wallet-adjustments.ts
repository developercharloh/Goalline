import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { accounts } from "./accounts";
import { transactions } from "./transactions";

export const adminUserWalletAdjustments = pgTable("probet_user_wallet_adjustments", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "restrict" }),
  transactionId: text("transaction_id").notNull().unique().references(() => transactions.id, { onDelete: "restrict" }),
  direction: text("direction").$type<"credit" | "debit">().notNull(),
  amountCents: integer("amount_cents").notNull(),
  reason: text("reason").notNull(),
  createdByAdminAccountId: text("created_by_admin_account_id").notNull().references(() => accounts.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("probet_user_wallet_adjustment_direction_check", sql`${table.direction} IN ('credit', 'debit')`),
  check("probet_user_wallet_adjustment_amount_check", sql`${table.amountCents} > 0`),
  check("probet_user_wallet_adjustment_reason_check", sql`length(trim(${table.reason})) BETWEEN 3 AND 200`),
  index("probet_user_wallet_adjustment_account_created_idx").on(table.accountId, table.createdAt),
]);

export type AdminUserWalletAdjustmentRow = typeof adminUserWalletAdjustments.$inferSelect;
