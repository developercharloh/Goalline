import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { accounts } from "./accounts";

export const affiliatePayoutRequests = pgTable("probet_affiliate_payout_requests", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  amountDiamonds: integer("amount_diamonds").notNull(),
  mpesaPhone: text("mpesa_phone").notNull(),
  mpesaName: text("mpesa_name").notNull(),
  status: text("status").$type<"pending" | "approved" | "paid" | "rejected">().notNull().default("pending"),
  paymentReference: text("payment_reference"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedByAccountId: text("reviewed_by_account_id").references(() => accounts.id, { onDelete: "set null" }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
}, (table) => [
  check("probet_affiliate_payout_amount_positive", sql`${table.amountDiamonds} > 0`),
  check("probet_affiliate_payout_status_check", sql`${table.status} in ('pending', 'approved', 'paid', 'rejected')`),
  index("probet_affiliate_payout_account_requested_idx").on(table.accountId, table.requestedAt),
  index("probet_affiliate_payout_status_requested_idx").on(table.status, table.requestedAt),
]);

export const insertAffiliatePayoutRequestSchema = createInsertSchema(affiliatePayoutRequests);
export type AffiliatePayoutRequestRow = typeof affiliatePayoutRequests.$inferSelect;
