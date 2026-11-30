import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  accounts,
  db,
  purchases,
  referralCommissions,
  referralPortalAccess,
  referrals,
  tipPackages,
} from "@workspace/db";
import {
  GetReferralPortalAccessResponse,
  GetReferralPortalDashboardResponse,
  RequestReferralPortalAccessBody,
  RequestReferralPortalAccessResponse,
} from "@workspace/api-zod";
import { createReferralCode, REFERRAL_BONUS_DIAMONDS } from "../lib/referrals.js";

const router: IRouter = Router();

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

function accessResponse(row: typeof referralPortalAccess.$inferSelect | undefined) {
  return row
    ? {
        status: row.status,
        requestedRole: row.requestedRole,
        requestedAt: row.requestedAt.toISOString(),
        reviewedAt: row.reviewedAt?.toISOString() ?? null,
      }
    : { status: "not_requested" as const, requestedRole: "none" as const, requestedAt: null, reviewedAt: null };
}

async function ensurePendingAccessRequest(accountId: string) {
  await db.insert(referralPortalAccess).values({
    accountId,
    requestedRole: "referee",
    status: "pending",
  }).onConflictDoNothing({ target: referralPortalAccess.accountId });
  const [row] = await db.select().from(referralPortalAccess)
    .where(eq(referralPortalAccess.accountId, accountId))
    .limit(1);
  return row;
}

router.get("/portal/access-request", requireAccount, async (req, res): Promise<void> => {
  if (req.probetAccountRole === "admin") {
    res.json(GetReferralPortalAccessResponse.parse({
      status: "approved",
      requestedRole: "admin",
      requestedAt: null,
      reviewedAt: null,
    }));
    return;
  }
  const row = await ensurePendingAccessRequest(req.probetAccountId!);
  res.json(GetReferralPortalAccessResponse.parse(accessResponse(row)));
});

router.post("/portal/access-request", requireAccount, async (req, res): Promise<void> => {
  const input = RequestReferralPortalAccessBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Could not create a referral access request." });
    return;
  }

  const accountId = req.probetAccountId!;
  if (req.probetAccountRole === "admin") {
    res.json(RequestReferralPortalAccessResponse.parse({
      status: "approved",
      requestedRole: "admin",
      requestedAt: null,
      reviewedAt: null,
    }));
    return;
  }
  const [current] = await db.select().from(referralPortalAccess)
    .where(eq(referralPortalAccess.accountId, accountId))
    .limit(1);
  if (current?.status === "approved" || current?.status === "pending") {
    res.json(RequestReferralPortalAccessResponse.parse(accessResponse(current)));
    return;
  }

  const [row] = await db.insert(referralPortalAccess).values({
    accountId,
    requestedRole: "referee",
    status: "pending",
  }).onConflictDoUpdate({
    target: referralPortalAccess.accountId,
    set: {
      requestedRole: "referee",
      status: "pending",
      requestedAt: new Date(),
      reviewedAt: null,
      reviewedByAccountId: null,
    },
  }).returning();
  res.json(RequestReferralPortalAccessResponse.parse(accessResponse(row)));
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

router.get("/portal/referral-dashboard", requireAccount, async (req, res): Promise<void> => {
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
        return [{
          packageId: pkg.id,
          packageTitle: pkg.title,
          diamonds: Math.round(pkg.priceCents / 100),
          purchasedAt: purchase.purchasedAt.toISOString(),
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
      purchasedPackages: packagePurchases,
      diamondsSpent,
      diamondsEarned,
      purchased: Boolean(row.rewardedAt || sales.length || packagePurchases.length),
      legacyCommission: row.rewardedAt ? {
        referralId: row.id,
        referrerUsername: referrer?.username ?? "Unknown",
        referredUsername: referred?.username ?? "Unknown",
        packageTitle: "Previous referral reward",
        purchaseDiamonds: 0,
        commissionDiamonds: REFERRAL_BONUS_DIAMONDS,
        createdAt: row.rewardedAt.toISOString(),
        legacy: true,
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
      }));
    }),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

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
  }));
});

export default router;
