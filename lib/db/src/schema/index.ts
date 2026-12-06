// Export your models here. Add one export per file
// export * from "./posts";
//
// Each model/table should ideally be split into different files.
// Each model/table should define a Drizzle table, insert schema, and types:
//
//   import { pgTable, text, serial } from "drizzle-orm/pg-core";
//   import { createInsertSchema } from "drizzle-zod";
//   import { z } from "zod/v4";
//
//   export const postsTable = pgTable("posts", {
//     id: serial("id").primaryKey(),
//     title: text("title").notNull(),
//   });
//
//   export const insertPostSchema = createInsertSchema(postsTable).omit({ id: true });
//   export type InsertPost = z.infer<typeof insertPostSchema>;
//   export type Post = typeof postsTable.$inferSelect;

export * from "./wallets";
export * from "./transactions";
export * from "./purchases";
export * from "./chat";
export * from "./community-chat";
export * from "./cashia-deposits";
export * from "./manual-deposits";
export * from "./payhero-deposits";
export * from "./accounts";
export * from "./referrals";
export * from "./referral-portal-access";
export * from "./referral-commissions";
export * from "./affiliate-payout-requests";
export * from "./affiliate-payout-adjustments";
export * from "./admin-user-wallet-adjustments";
export * from "./tip-packages";
export * from "./support-messages";