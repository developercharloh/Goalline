import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { accounts } from "./accounts";

export const affiliatePayoutAdjustments = pgTable("probet_affiliate_payout_adjustments", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  direction: text("direction").$type<"credit" | "debit">().notNull(),
  amountDiamonds: integer("amount_diamonds").notNull(),
  reason: text("reason").notNull(),
  createdByAdminAccountId: text("created_by_admin_account_id").references(() => accounts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("probet_affiliate_adjustment_direction_check", sql`${table.direction} in ('credit', 'debit')`),
  check("probet_affiliate_adjustment_amount_positive", sql`${table.amountDiamonds} > 0`),
  check("probet_affiliate_adjustment_reason_length", sql`length(trim(${table.reason})) between 3 and 200`),
  index("probet_affiliate_adjustment_account_created_idx").on(table.accountId, table.createdAt),
]);

export const insertAffiliatePayoutAdjustmentSchema = createInsertSchema(affiliatePayoutAdjustments);
export type AffiliatePayoutAdjustmentRow = typeof affiliatePayoutAdjustments.$inferSelect;
