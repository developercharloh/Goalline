import { sql } from "drizzle-orm";
import { check, integer, index, pgTable, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { referrals } from "./referrals";
import { transactions } from "./transactions";

export const referralCommissions = pgTable("probet_referral_commissions", {
  id: text("id").primaryKey(),
  referralId: text("referral_id").notNull().references(() => referrals.id, { onDelete: "cascade" }),
  purchaseTransactionId: text("purchase_transaction_id").notNull().references(() => transactions.id),
  packageId: text("package_id").notNull(),
  packageTitle: text("package_title").notNull(),
  purchaseDiamonds: integer("purchase_diamonds").notNull(),
  commissionDiamonds: integer("commission_diamonds").notNull(),
  payoutEligible: boolean("payout_eligible").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("probet_referral_commission_purchase_positive", sql`${table.purchaseDiamonds} > 0`),
  check("probet_referral_commission_amount_positive", sql`${table.commissionDiamonds} > 0`),
  uniqueIndex("probet_referral_commission_purchase_unique").on(table.purchaseTransactionId),
  index("probet_referral_commission_referral_created_idx").on(table.referralId, table.createdAt),
]);

export const insertReferralCommissionSchema = createInsertSchema(referralCommissions);
export type ReferralCommissionRow = typeof referralCommissions.$inferSelect;
