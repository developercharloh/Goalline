import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { accounts } from "./accounts";

export const referralPortalAccess = pgTable("probet_referral_portal_access", {
  accountId: text("account_id").primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  requestedRole: text("requested_role").$type<"admin" | "referee">().notNull(),
  status: text("status").$type<"pending" | "approved" | "revoked">().notNull().default("pending"),
  portalPasswordHash: text("portal_password_hash"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedByAccountId: text("reviewed_by_account_id").references(() => accounts.id, { onDelete: "set null" }),
}, (table) => [
  check("probet_referral_portal_access_role_check", sql`${table.requestedRole} in ('admin', 'referee')`),
  check("probet_referral_portal_access_status_check", sql`${table.status} in ('pending', 'approved', 'revoked')`),
  index("probet_referral_portal_access_status_requested_idx").on(table.status, table.requestedAt),
]);

export const insertReferralPortalAccessSchema = createInsertSchema(referralPortalAccess);
export type ReferralPortalAccessRow = typeof referralPortalAccess.$inferSelect;
