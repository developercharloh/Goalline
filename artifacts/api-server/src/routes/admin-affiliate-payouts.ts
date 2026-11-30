import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  accounts,
  affiliatePayoutAdjustments,
  affiliatePayoutRequests,
  db,
  referralCommissions,
  referralPortalAccess,
  referrals,
} from "@workspace/db";
import {
  GetAdminAffiliatePayoutOverviewResponse,
  CreateAdminAffiliatePayoutAdjustmentBody,
  CreateAdminAffiliatePayoutAdjustmentParams,
  CreateAdminAffiliatePayoutAdjustmentResponse,
  ReviewAffiliatePayoutRequestBody,
  ReviewAffiliatePayoutRequestParams,
  ReviewAffiliatePayoutRequestResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../lib/admin-access.js";
import { calculateAffiliatePayoutBalances } from "../lib/affiliate-payouts.js";

const router: IRouter = Router();
router.use("/admin", requireAdmin);

router.get("/admin/referral-portal/commissions", async (_req, res): Promise<void> => {
  const [affiliates, commissionRows, referralRows, payoutRows, adjustmentRows] = await Promise.all([
    db.select({
      accountId: referralPortalAccess.accountId,
      username: accounts.username,
      fullName: accounts.fullName,
      email: accounts.email,
      status: referralPortalAccess.status,
    }).from(referralPortalAccess)
      .innerJoin(accounts, eq(referralPortalAccess.accountId, accounts.id))
      .where(and(
        eq(referralPortalAccess.requestedRole, "referee"),
        inArray(referralPortalAccess.status, ["approved", "revoked"]),
      ))
      .orderBy(desc(referralPortalAccess.requestedAt)),
    db.select({
      accountId: referrals.referrerAccountId,
      total: sql<string>`coalesce(sum(${referralCommissions.commissionDiamonds}), 0)`,
    }).from(referralCommissions)
      .innerJoin(referrals, eq(referralCommissions.referralId, referrals.id))
      .where(eq(referralCommissions.payoutEligible, true))
      .groupBy(referrals.referrerAccountId),
    db.select({
      accountId: referrals.referrerAccountId,
      total: sql<string>`count(*)`,
    }).from(referrals)
      .groupBy(referrals.referrerAccountId),
    db.select({
      id: affiliatePayoutRequests.id,
      accountId: affiliatePayoutRequests.accountId,
      username: accounts.username,
      fullName: accounts.fullName,
      email: accounts.email,
      amountDiamonds: affiliatePayoutRequests.amountDiamonds,
      mpesaPhone: affiliatePayoutRequests.mpesaPhone,
      mpesaName: affiliatePayoutRequests.mpesaName,
      status: affiliatePayoutRequests.status,
      requestedAt: affiliatePayoutRequests.requestedAt,
      reviewedAt: affiliatePayoutRequests.reviewedAt,
      paidAt: affiliatePayoutRequests.paidAt,
      paymentReference: affiliatePayoutRequests.paymentReference,
    }).from(affiliatePayoutRequests)
      .innerJoin(accounts, eq(affiliatePayoutRequests.accountId, accounts.id))
      .orderBy(desc(affiliatePayoutRequests.requestedAt)),
    db.select().from(affiliatePayoutAdjustments)
      .orderBy(desc(affiliatePayoutAdjustments.createdAt)),
  ]);

  const commissionsByAccount = new Map(commissionRows.map((row) => [row.accountId, Number(row.total)]));
  const referralsByAccount = new Map(referralRows.map((row) => [row.accountId, Number(row.total)]));
  const payoutsByAccount = new Map<string, typeof payoutRows>();
  const adjustmentsByAccount = new Map<string, typeof adjustmentRows>();
  for (const payout of payoutRows) {
    const rows = payoutsByAccount.get(payout.accountId) ?? [];
    rows.push(payout);
    payoutsByAccount.set(payout.accountId, rows);
  }
  for (const adjustment of adjustmentRows) {
    const rows = adjustmentsByAccount.get(adjustment.accountId) ?? [];
    rows.push(adjustment);
    adjustmentsByAccount.set(adjustment.accountId, rows);
  }

  const affiliateSummaries = affiliates.map((affiliate) => {
    const requests = payoutsByAccount.get(affiliate.accountId) ?? [];
    const adjustments = adjustmentsByAccount.get(affiliate.accountId) ?? [];
    const wallet = calculateAffiliatePayoutBalances(
      commissionsByAccount.get(affiliate.accountId) ?? 0,
      requests.map((request) => ({
        amountDiamonds: request.amountDiamonds,
        status: request.status,
      })),
      adjustments.map((adjustment) => ({
        amountDiamonds: adjustment.amountDiamonds,
        direction: adjustment.direction,
      })),
    );
    return {
      ...affiliate,
      referralCount: referralsByAccount.get(affiliate.accountId) ?? 0,
      ...wallet,
    };
  });

  res.json(GetAdminAffiliatePayoutOverviewResponse.parse({
    totals: {
      affiliateCount: affiliateSummaries.length,
      activeAffiliateCount: affiliateSummaries.filter((affiliate) => affiliate.status === "approved").length,
      totalEarnedDiamonds: affiliateSummaries.reduce((sum, affiliate) => sum + affiliate.totalEarnedDiamonds, 0),
      manualAdjustmentDiamonds: affiliateSummaries.reduce((sum, affiliate) => sum + affiliate.manualAdjustmentDiamonds, 0),
      availableDiamonds: affiliateSummaries.reduce((sum, affiliate) => sum + affiliate.availableDiamonds, 0),
      pendingDiamonds: affiliateSummaries.reduce((sum, affiliate) => sum + affiliate.pendingDiamonds, 0),
      paidDiamonds: affiliateSummaries.reduce((sum, affiliate) => sum + affiliate.paidDiamonds, 0),
    },
    affiliates: affiliateSummaries,
    requests: payoutRows.map((request) => ({
      ...request,
      requestedAt: request.requestedAt.toISOString(),
      reviewedAt: request.reviewedAt?.toISOString() ?? null,
      paidAt: request.paidAt?.toISOString() ?? null,
    })),
    adjustments: adjustmentRows.flatMap((adjustment) => {
      const affiliate = affiliates.find((row) => row.accountId === adjustment.accountId);
      if (!affiliate) return [];
      return [{
        id: adjustment.id,
        accountId: adjustment.accountId,
        username: affiliate.username,
        fullName: affiliate.fullName,
        email: affiliate.email,
        direction: adjustment.direction,
        amountDiamonds: adjustment.amountDiamonds,
        reason: adjustment.reason,
        createdByAdminAccountId: adjustment.createdByAdminAccountId,
        createdAt: adjustment.createdAt.toISOString(),
      }];
    }),
  }));
});

router.post("/admin/referral-portal/affiliates/:accountId/adjustments", async (req, res): Promise<void> => {
  const params = CreateAdminAffiliatePayoutAdjustmentParams.safeParse(req.params);
  const parsed = CreateAdminAffiliatePayoutAdjustmentBody.safeParse(req.body);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!params.success || !parsed.success || reason.length < 3 || reason.length > 200) {
    res.status(400).json({ error: "Enter a valid adjustment direction, whole-Diamond amount, and reason (3–200 characters)." });
    return;
  }

  const accountId = params.data.accountId;
  const adminAccountId = req.probetAccountId!;
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM probet_accounts WHERE id = ${accountId} FOR UPDATE`);
    const [affiliate] = await tx.select({
      accountId: accounts.id,
      username: accounts.username,
      fullName: accounts.fullName,
      email: accounts.email,
    }).from(referralPortalAccess)
      .innerJoin(accounts, eq(referralPortalAccess.accountId, accounts.id))
      .where(and(
        eq(referralPortalAccess.accountId, accountId),
        eq(referralPortalAccess.requestedRole, "referee"),
      ))
      .limit(1);
    if (!affiliate) return { kind: "missing" as const };

    const [commissionTotal] = await tx.select({
      total: sql<string>`coalesce(sum(${referralCommissions.commissionDiamonds}), 0)`,
    }).from(referralCommissions)
      .innerJoin(referrals, eq(referralCommissions.referralId, referrals.id))
      .where(and(
        eq(referrals.referrerAccountId, accountId),
        eq(referralCommissions.payoutEligible, true),
      ));
    const requests = await tx.select({
      amountDiamonds: affiliatePayoutRequests.amountDiamonds,
      status: affiliatePayoutRequests.status,
    }).from(affiliatePayoutRequests)
      .where(eq(affiliatePayoutRequests.accountId, accountId));
    const adjustments = await tx.select({
      amountDiamonds: affiliatePayoutAdjustments.amountDiamonds,
      direction: affiliatePayoutAdjustments.direction,
    }).from(affiliatePayoutAdjustments)
      .where(eq(affiliatePayoutAdjustments.accountId, accountId));
    const wallet = calculateAffiliatePayoutBalances(
      Number(commissionTotal?.total ?? 0),
      requests,
      adjustments,
    );
    if (parsed.data.direction === "debit" && parsed.data.amountDiamonds > wallet.availableDiamonds) {
      return { kind: "insufficient" as const, availableDiamonds: wallet.availableDiamonds };
    }

    const [adjustment] = await tx.insert(affiliatePayoutAdjustments).values({
      id: randomUUID(),
      accountId,
      direction: parsed.data.direction,
      amountDiamonds: parsed.data.amountDiamonds,
      reason,
      createdByAdminAccountId: adminAccountId,
    }).returning();
    return { kind: "created" as const, affiliate, adjustment };
  });

  if (result.kind === "missing") {
    res.status(404).json({ error: "Registered affiliate not found." });
    return;
  }
  if (result.kind === "insufficient") {
    res.status(409).json({ error: `Only ${result.availableDiamonds} unreserved Diamonds are available to debit.` });
    return;
  }

  res.status(201).json(CreateAdminAffiliatePayoutAdjustmentResponse.parse({
    id: result.adjustment.id,
    accountId: result.affiliate.accountId,
    username: result.affiliate.username,
    fullName: result.affiliate.fullName,
    email: result.affiliate.email,
    direction: result.adjustment.direction,
    amountDiamonds: result.adjustment.amountDiamonds,
    reason: result.adjustment.reason,
    createdByAdminAccountId: result.adjustment.createdByAdminAccountId,
    createdAt: result.adjustment.createdAt.toISOString(),
  }));
});

router.patch("/admin/referral-portal/payouts/:payoutId", async (req, res): Promise<void> => {
  const params = ReviewAffiliatePayoutRequestParams.safeParse(req.params);
  const parsed = ReviewAffiliatePayoutRequestBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Enter a valid payout action." });
    return;
  }

  const paymentReference = parsed.data.paymentReference?.trim() ?? "";
  if (parsed.data.action === "mark_paid" && (paymentReference.length < 3 || paymentReference.length > 80)) {
    res.status(400).json({ error: "Enter the M-Pesa transaction reference before recording payment." });
    return;
  }
  const accountId = req.probetAccountId!;
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(affiliatePayoutRequests)
      .where(eq(affiliatePayoutRequests.id, params.data.payoutId))
      .for("update")
      .limit(1);
    if (!current) return { kind: "missing" as const };

    if (parsed.data.action === "approve" || parsed.data.action === "reject") {
      if (current.status !== "pending") return { kind: "conflict" as const };
      const [updated] = await tx.update(affiliatePayoutRequests)
        .set({
          status: parsed.data.action === "approve" ? "approved" : "rejected",
          reviewedAt: now,
          reviewedByAccountId: accountId,
        })
        .where(eq(affiliatePayoutRequests.id, current.id))
        .returning();
      return { kind: "updated" as const, request: updated };
    }

    if (current.status !== "approved") return { kind: "conflict" as const };
    const [updated] = await tx.update(affiliatePayoutRequests)
      .set({
        status: "paid",
        paymentReference,
        paidAt: now,
      })
      .where(eq(affiliatePayoutRequests.id, current.id))
      .returning();
    return { kind: "updated" as const, request: updated };
  });

  if (result.kind === "missing") {
    res.status(404).json({ error: "Affiliate payout request not found." });
    return;
  }
  if (result.kind === "conflict") {
    res.status(409).json({ error: "This payout request has already moved to another status." });
    return;
  }

  const [payout] = await db.select({
    id: affiliatePayoutRequests.id,
    accountId: affiliatePayoutRequests.accountId,
    username: accounts.username,
    fullName: accounts.fullName,
    email: accounts.email,
    amountDiamonds: affiliatePayoutRequests.amountDiamonds,
    mpesaPhone: affiliatePayoutRequests.mpesaPhone,
    mpesaName: affiliatePayoutRequests.mpesaName,
    status: affiliatePayoutRequests.status,
    requestedAt: affiliatePayoutRequests.requestedAt,
    reviewedAt: affiliatePayoutRequests.reviewedAt,
    paidAt: affiliatePayoutRequests.paidAt,
    paymentReference: affiliatePayoutRequests.paymentReference,
  }).from(affiliatePayoutRequests)
    .innerJoin(accounts, eq(affiliatePayoutRequests.accountId, accounts.id))
    .where(eq(affiliatePayoutRequests.id, result.request.id))
    .limit(1);
  res.json(ReviewAffiliatePayoutRequestResponse.parse({
    ...payout,
    requestedAt: payout.requestedAt.toISOString(),
    reviewedAt: payout.reviewedAt?.toISOString() ?? null,
    paidAt: payout.paidAt?.toISOString() ?? null,
  }));
});

export default router;
