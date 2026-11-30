import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import {
  accounts,
  affiliatePayoutAdjustments,
  affiliatePayoutRequests,
  accountSessions,
  db,
  purchases,
  referralCommissions,
  referralPortalAccess,
  referrals,
  tipPackages,
} from "@workspace/db";
import {
  SignInAffiliatePortalBody,
  SignInAffiliatePortalResponse,
  GetReferralPortalDashboardResponse,
  CreateAffiliatePayoutRequestBody,
  CreateAffiliatePayoutRequestResponse,
} from "@workspace/api-zod";
import { createReferralCode, REFERRAL_BONUS_DIAMONDS } from "../lib/referrals.js";
import { calculateAffiliatePayoutBalances, normalizeMpesaNumber } from "../lib/affiliate-payouts.js";
import {
  clearSessionCookie,
  createSessionRecord,
  hashPassword,
  publicAccount,
  setSessionCookie,
  verifyPassword,
} from "../lib/account-session.js";
import { hasActiveTipAccess, tipAccessExpiresAt } from "../lib/tip-access.js";

const router: IRouter = Router();
const signInLimit = rateLimit({ windowMs: 15 * 60_000, limit: 12, standardHeaders: true, legacyHeaders: false, validate: false });
const payoutRequestLimit = rateLimit({ windowMs: 60 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false, validate: false });

router.use("/portal", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const host = req.get("x-forwarded-host") || req.get("host");
    try {
      if (origin && host && new URL(origin).host !== host) {
        res.status(403).json({ error: "Cross-site requests are not allowed." });
        return;
      }
    } catch {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
  }
  next();
});

function requireAccount(req: Request, res: Response, next: NextFunction): void {
  if (!req.probetAccountId) {
    res.status(401).json({ error: "Sign in to continue." });
    return;
  }
  next();
}

function payoutHistoryItem(row: typeof affiliatePayoutRequests.$inferSelect) {
  return {
    id: row.id,
    amountDiamonds: row.amountDiamonds,
    mpesaPhone: row.mpesaPhone,
    mpesaName: row.mpesaName,
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null,
    paymentReference: row.paymentReference,
  };
}

async function getPayoutWallet(accountId: string) {
  const [commissionTotal] = await db.select({
    total: sql<string>`coalesce(sum(${referralCommissions.commissionDiamonds}), 0)`,
  }).from(referralCommissions)
    .innerJoin(referrals, eq(referralCommissions.referralId, referrals.id))
    .where(and(
      eq(referrals.referrerAccountId, accountId),
      eq(referralCommissions.payoutEligible, true),
    ));
  const requests = await db.select().from(affiliatePayoutRequests)
    .where(eq(affiliatePayoutRequests.accountId, accountId))
    .orderBy(desc(affiliatePayoutRequests.requestedAt));
  const adjustments = await db.select().from(affiliatePayoutAdjustments)
    .where(eq(affiliatePayoutAdjustments.accountId, accountId))
    .orderBy(desc(affiliatePayoutAdjustments.createdAt));
  const wallet = calculateAffiliatePayoutBalances(
    Number(commissionTotal?.total ?? 0),
    requests.map((request) => ({ amountDiamonds: request.amountDiamonds, status: request.status })),
    adjustments.map((adjustment) => ({
      amountDiamonds: adjustment.amountDiamonds,
      direction: adjustment.direction,
    })),
  );
  return {
    wallet,
    requests: requests.map(payoutHistoryItem),
    adjustments: adjustments.map((adjustment) => ({
      id: adjustment.id,
      direction: adjustment.direction,
      amountDiamonds: adjustment.amountDiamonds,
      reason: adjustment.reason,
      createdAt: adjustment.createdAt.toISOString(),
    })),
  };
}

async function requireAffiliatePortalSession(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.signedCookies?.probet_affiliate_portal_account !== req.probetAccountId) {
    if (req.probetSessionHash) {
      await db.delete(accountSessions).where(eq(accountSessions.tokenHash, req.probetSessionHash));
    }
    clearSessionCookie(res);
    res.clearCookie("probet_affiliate_portal_account", {
      signed: true,
      httpOnly: true,
      sameSite: "lax",
      secure: req.secure || req.get("x-forwarded-proto") === "https",
      path: "/",
    });
    res.status(401).json({ error: "Sign in with the affiliate password issued by the main administrator." });
    return;
  }
  next();
}

router.post("/portal/signin", signInLimit, async (req, res): Promise<void> => {
  const input = SignInAffiliatePortalBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Enter your affiliate email and password." });
    return;
  }

  const email = input.data.email.trim().toLowerCase();
  const [account] = await db.select().from(accounts)
    .where(eq(accounts.email, email))
    .limit(1);
  let allowed = false;

  if (account?.role === "admin") {
    allowed = await verifyPassword(input.data.password, account.passwordHash);
  } else if (account) {
    const [access] = await db.select({
      status: referralPortalAccess.status,
      portalPasswordHash: referralPortalAccess.portalPasswordHash,
    }).from(referralPortalAccess)
      .where(eq(referralPortalAccess.accountId, account.id))
      .limit(1);
    if (access?.status === "approved" && access.portalPasswordHash) {
      allowed = await verifyPassword(input.data.password, access.portalPasswordHash);
    } else {
      await hashPassword(input.data.password);
    }
  } else {
    await hashPassword(input.data.password);
  }

  if (!account || !allowed) {
    res.status(401).json({ error: "Affiliate sign-in failed. Check your credentials or ask the main admin to register you." });
    return;
  }

  const { token, session } = createSessionRecord(account.id);
  await db.insert(accountSessions).values(session);
  setSessionCookie(req, res, token);
  res.cookie("probet_affiliate_portal_account", account.id, {
    signed: true,
    httpOnly: true,
    sameSite: "lax",
    secure: req.secure || req.get("x-forwarded-proto") === "https",
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: "/",
  });
  res.json(SignInAffiliatePortalResponse.parse({ account: publicAccount(account) }));
});

async function ensureReferralCode(accountId: string): Promise<string | null> {
  const [current] = await db.select({ referralCode: accounts.referralCode })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  if (current?.referralCode) return current.referralCode;

  const [updated] = await db.update(accounts)
    .set({ referralCode: createReferralCode() })
    .where(and(eq(accounts.id, accountId), isNull(accounts.referralCode)))
    .returning({ referralCode: accounts.referralCode });
  if (updated?.referralCode) return updated.referralCode;

  const [latest] = await db.select({ referralCode: accounts.referralCode })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  return latest?.referralCode ?? null;
}

router.get("/portal/referral-dashboard", requireAccount, requireAffiliatePortalSession, async (req, res): Promise<void> => {
  const accountId = req.probetAccountId!;
  const [viewerAccess] = req.probetAccountRole === "admin" ? [] : await db.select().from(referralPortalAccess)
    .where(eq(referralPortalAccess.accountId, accountId))
    .limit(1);
  const mainAdmin = req.probetAccountRole === "admin";
  if (!mainAdmin && viewerAccess?.status !== "approved") {
    res.status(403).json({ error: "Referral portal access has not been approved." });
    return;
  }

  const referralCode = await ensureReferralCode(accountId);
  if (!referralCode) {
    res.status(503).json({ error: "Your invite link is not ready yet. Try again shortly." });
    return;
  }

  const viewerRole = mainAdmin ? "admin" : viewerAccess!.requestedRole;
  const approvedAccessRows = viewerRole === "admin"
    ? await db.select({
        accountId: referralPortalAccess.accountId,
        requestedRole: referralPortalAccess.requestedRole,
      }).from(referralPortalAccess)
        .where(eq(referralPortalAccess.status, "approved"))
    : [{ accountId, requestedRole: viewerAccess!.requestedRole }];
  if (mainAdmin && !approvedAccessRows.some((row) => row.accountId === accountId)) {
    approvedAccessRows.push({ accountId, requestedRole: "admin" });
  }
  const referrerIds = [...new Set(approvedAccessRows.map((row) => row.accountId))];

  const referralRows = referrerIds.length
    ? await db.select({
        id: referrals.id,
        referrerAccountId: referrals.referrerAccountId,
        referredAccountId: referrals.referredAccountId,
        createdAt: referrals.createdAt,
        rewardedAt: referrals.rewardedAt,
      }).from(referrals)
        .where(inArray(referrals.referrerAccountId, referrerIds))
        .orderBy(desc(referrals.createdAt))
    : [];
  const accountIds = [...new Set([
    ...referrerIds,
    ...referralRows.map((row) => row.referredAccountId),
  ])];
  const accountRows = accountIds.length
    ? await db.select({
        id: accounts.id,
        username: accounts.username,
        fullName: accounts.fullName,
      }).from(accounts).where(inArray(accounts.id, accountIds))
    : [];
  const accountById = new Map(accountRows.map((row) => [row.id, row]));
  const referralIds = referralRows.map((row) => row.id);
  const accessCheckedAt = new Date();
  const referredOwners = [...new Set(referralRows.map((row) => `account:${row.referredAccountId}`))];
  const currentPurchaseRows = referredOwners.length
    ? await db.select({
        owner: purchases.owner,
        packageId: purchases.packageId,
        purchasedAt: purchases.createdAt,
      }).from(purchases).where(inArray(purchases.owner, referredOwners))
    : [];
  const packageIds = [...new Set(currentPurchaseRows.map((row) => row.packageId))];
  const packageRows = packageIds.length
    ? await db.select({
        id: tipPackages.id,
        title: tipPackages.title,
        priceCents: tipPackages.priceCents,
        isSample: tipPackages.isSample,
      }).from(tipPackages).where(inArray(tipPackages.id, packageIds))
    : [];
  const packageById = new Map(packageRows.map((row) => [row.id, row]));
  const commissionRows = referralIds.length
    ? await db.select({
        referralId: referralCommissions.referralId,
        packageId: referralCommissions.packageId,
        packageTitle: referralCommissions.packageTitle,
        purchaseDiamonds: referralCommissions.purchaseDiamonds,
        commissionDiamonds: referralCommissions.commissionDiamonds,
         payoutEligible: referralCommissions.payoutEligible,
        createdAt: referralCommissions.createdAt,
      }).from(referralCommissions)
        .where(inArray(referralCommissions.referralId, referralIds))
        .orderBy(desc(referralCommissions.createdAt))
    : [];

  const purchasesByOwner = new Map<string, typeof currentPurchaseRows>();
  for (const purchase of currentPurchaseRows) {
    const rows = purchasesByOwner.get(purchase.owner) ?? [];
    rows.push(purchase);
    purchasesByOwner.set(purchase.owner, rows);
  }
  const commissionsByReferral = new Map<string, typeof commissionRows>();
  for (const commission of commissionRows) {
    const rows = commissionsByReferral.get(commission.referralId) ?? [];
    rows.push(commission);
    commissionsByReferral.set(commission.referralId, rows);
  }

  const referralSummaries = referralRows.map((row) => {
    const referrer = accountById.get(row.referrerAccountId);
    const referred = accountById.get(row.referredAccountId);
    const packagePurchases = (purchasesByOwner.get(`account:${row.referredAccountId}`) ?? [])
      .flatMap((purchase) => {
        const pkg = packageById.get(purchase.packageId);
        if (!pkg || pkg.isSample || pkg.priceCents <= 0) return [];
        const expiry = tipAccessExpiresAt(purchase.purchasedAt, pkg.id);
        return [{
          packageId: pkg.id,
          packageTitle: pkg.title,
          diamonds: Math.round(pkg.priceCents / 100),
          purchasedAt: purchase.purchasedAt.toISOString(),
          status: hasActiveTipAccess(
            { createdAt: purchase.purchasedAt, packageId: pkg.id },
            pkg.priceCents,
            accessCheckedAt,
            pkg.id,
          ) ? "active" as const : "inactive" as const,
          expiresAt: expiry.toISOString(),
        }];
      });
    const sales = commissionsByReferral.get(row.id) ?? [];
    const trackedPackageIds = new Set(sales.map((sale) => sale.packageId));
    const untrackedSpend = packagePurchases
      .filter((purchase) => !trackedPackageIds.has(purchase.packageId))
      .reduce((sum, purchase) => sum + purchase.diamonds, 0);
    const diamondsSpent = sales.reduce((sum, sale) => sum + sale.purchaseDiamonds, 0) + untrackedSpend;
    const diamondsEarned = sales.reduce((sum, sale) => sum + sale.commissionDiamonds, 0)
      + (row.rewardedAt ? REFERRAL_BONUS_DIAMONDS : 0);
    return {
      referralId: row.id,
      referrerAccountId: row.referrerAccountId,
      referrerUsername: referrer?.username ?? "Unknown",
      referrerFullName: referrer?.fullName ?? "Unknown",
      referredUsername: referred?.username ?? "Unknown",
      referredFullName: referred?.fullName ?? "Unknown",
      joinedAt: row.createdAt.toISOString(),
      packageStatus: packagePurchases.some((purchase) => purchase.status === "active") ? "active" as const : "inactive" as const,
      purchasedPackages: packagePurchases,
      diamondsSpent,
      diamondsEarned,
      purchased: packagePurchases.some((purchase) => purchase.status === "active"),
      legacyCommission: row.rewardedAt ? {
        referralId: row.id,
        referrerUsername: referrer?.username ?? "Unknown",
        referredUsername: referred?.username ?? "Unknown",
        packageTitle: "Previous referral reward",
        purchaseDiamonds: 0,
        commissionDiamonds: REFERRAL_BONUS_DIAMONDS,
        createdAt: row.rewardedAt.toISOString(),
        legacy: true,
         payoutEligible: false,
      } : null,
      sales,
    };
  });

  const refereeSummaries = approvedAccessRows.flatMap((access) => {
    const account = accountById.get(access.accountId);
    if (!account) return [];
    const ownReferrals = referralSummaries.filter((row) => row.referrerAccountId === access.accountId);
    return [{
      accountId: access.accountId,
      username: account.username,
      fullName: account.fullName,
      requestedRole: access.requestedRole,
      invitedCount: ownReferrals.length,
      purchasedCount: ownReferrals.filter((row) => row.purchased).length,
      diamondsSpent: ownReferrals.reduce((sum, row) => sum + row.diamondsSpent, 0),
      diamondsEarned: ownReferrals.reduce((sum, row) => sum + row.diamondsEarned, 0),
    }];
  });
  const commissions = [
    ...referralSummaries.flatMap((row) => row.legacyCommission ? [row.legacyCommission] : []),
    ...referralSummaries.flatMap((row) => {
      const referrer = accountById.get(row.referrerAccountId);
      return row.sales.map((sale) => ({
        referralId: row.referralId,
        referrerUsername: referrer?.username ?? "Unknown",
        referredUsername: row.referredUsername,
        packageTitle: sale.packageTitle,
        purchaseDiamonds: sale.purchaseDiamonds,
        commissionDiamonds: sale.commissionDiamonds,
        createdAt: sale.createdAt.toISOString(),
        legacy: false,
         payoutEligible: sale.payoutEligible,
      }));
    }),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const payoutState = mainAdmin
    ? {
        wallet: { totalEarnedDiamonds: 0, manualAdjustmentDiamonds: 0, availableDiamonds: 0, pendingDiamonds: 0, paidDiamonds: 0 },
        requests: [],
        adjustments: [],
      }
    : await getPayoutWallet(accountId);

  res.json(GetReferralPortalDashboardResponse.parse({
    viewerRole,
    referralCode,
    totals: {
      invitedCount: referralSummaries.length,
      purchasedCount: referralSummaries.filter((row) => row.purchased).length,
      diamondsSpent: referralSummaries.reduce((sum, row) => sum + row.diamondsSpent, 0),
      diamondsEarned: referralSummaries.reduce((sum, row) => sum + row.diamondsEarned, 0),
    },
    referees: refereeSummaries,
    referrals: referralSummaries.map(({ legacyCommission: _legacy, sales: _sales, referrerAccountId: _referrerId, purchased: _purchased, ...row }) => row),
    commissions,
    payoutWallet: payoutState.wallet,
    payoutRequests: payoutState.requests,
    payoutAdjustments: payoutState.adjustments,
  }));
});

router.post("/portal/payout-requests", payoutRequestLimit, requireAccount, requireAffiliatePortalSession, async (req, res): Promise<void> => {
  const parsed = CreateAffiliatePayoutRequestBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid M-Pesa number, account name, and whole-Diamond amount." });
    return;
  }
  const phone = normalizeMpesaNumber(parsed.data.mpesaPhone);
  const mpesaName = parsed.data.mpesaName.trim();
  if (!phone || mpesaName.length < 2 || mpesaName.length > 100) {
    res.status(400).json({ error: "Enter a valid Kenyan M-Pesa number and account name." });
    return;
  }

  const accountId = req.probetAccountId!;
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM probet_accounts WHERE id = ${accountId} FOR UPDATE`);
    const [access] = await tx.select({
      status: referralPortalAccess.status,
      requestedRole: referralPortalAccess.requestedRole,
    }).from(referralPortalAccess)
      .where(eq(referralPortalAccess.accountId, accountId))
      .for("update")
      .limit(1);
    if (access?.status !== "approved" || access.requestedRole !== "referee") {
      return { kind: "not-affiliate" as const };
    }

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
    if (parsed.data.amountDiamonds > wallet.availableDiamonds) {
      return { kind: "insufficient" as const, availableDiamonds: wallet.availableDiamonds };
    }

    const [request] = await tx.insert(affiliatePayoutRequests).values({
      id: randomUUID(),
      accountId,
      amountDiamonds: parsed.data.amountDiamonds,
      mpesaPhone: phone,
      mpesaName,
      status: "pending",
    }).returning();
    return { kind: "created" as const, request };
  });

  if (result.kind === "not-affiliate") {
    res.status(403).json({ error: "Only an active registered affiliate can request a payout." });
    return;
  }
  if (result.kind === "insufficient") {
    res.status(409).json({ error: `Only ${result.availableDiamonds} Diamonds are currently available for payout.` });
    return;
  }
  res.status(201).json(CreateAffiliatePayoutRequestResponse.parse(payoutHistoryItem(result.request)));
});

export default router;
