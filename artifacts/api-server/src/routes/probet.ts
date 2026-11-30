import { Router, type IRouter, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { accounts, db, referrals, referralCommissions, referralPortalAccess, wallets, transactions, purchases, supportMessages, cashiaDeposits, depositCredits, payheroDepositCredits, tipEntries, tipPackages } from "@workspace/db";
import { GetDashboardResponse, GetWalletResponse, GetTransactionsResponse, GetTipsResponse, GetReferralSummaryResponse, PurchaseTipsBody, PurchaseTipsResponse, GetSupportMessagesResponse, SendSupportMessageBody, SendSupportMessageResponse } from "@workspace/api-zod";
import { rateLimit } from "express-rate-limit";
import { ensureTipCatalogSeed, vipPackageMetadata, vipTipPackageIds } from "../lib/tip-catalog.js";
import { CashiaApiError, cashiaStagingCheckoutEnabled, createCashiaStagingSession } from "../lib/cashia.js";
import { CreateCashiaDepositBody, CreateCashiaDepositResponse, GetCashiaDepositStatusParams, GetCashiaDepositStatusResponse } from "@workspace/api-zod";
import { identity, linkGuestWallet, linkGuestWalletToAccount, WalletLinkError } from "../lib/wallet-identity.js";
import { accountOwner } from "../lib/account-session.js";
import manualDepositRouter from "./manual-deposits.js";
import { payheroEnabled } from "../lib/payhero.js";
import { hasActiveTipAccess, tipAccessExpiresAt, tipPackageDurationDays } from "../lib/tip-access.js";
import { createReferralCode, getReferralCommissionDiamonds, REFERRAL_BONUS_DIAMONDS } from "../lib/referrals.js";

const router: IRouter = Router();
router.use("/probet", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
router.use("/probet", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, validate: false }));
router.use("/probet", (req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const host = req.get("x-forwarded-host") || req.get("host");
    if (origin && new URL(origin).host !== host) {
      res.status(403).json({ error: "Cross-site requests are not allowed." }); return;
    }
  }
  next();
});

router.use(manualDepositRouter);

async function walletFor(owner: string) {
  const [wallet] = await db.select().from(wallets).where(eq(wallets.owner, owner));
  const [[credits], [payheroCredits]] = await Promise.all([
    db.select({ total: sql<string>`coalesce(sum(${depositCredits.amountCents}), 0)` }).from(depositCredits).where(eq(depositCredits.owner, owner)),
    db.select({ total: sql<string>`coalesce(sum(${payheroDepositCredits.amountCents}), 0)` }).from(payheroDepositCredits).where(eq(payheroDepositCredits.owner, owner)),
  ]);
  return {
    balance: wallet.balanceCents / 100,
    depositedBalance: (Number(credits.total) + Number(payheroCredits.total)) / 100,
    currency: "KES",
    isDemo: wallet.isDemo,
    paymentsEnabled: payheroEnabled(),
    provider: "Safaricom M-Pesa",
    stagingCheckoutEnabled: cashiaStagingCheckoutEnabled(),
  };
}
async function transactionsFor(owner: string, isDemo: boolean) {
  const rows = await db.select().from(transactions).where(eq(transactions.owner, owner)).orderBy(desc(transactions.createdAt));
  const [credits, payheroCredits] = await Promise.all([
    db.select().from(depositCredits).where(eq(depositCredits.owner, owner)),
    db.select().from(payheroDepositCredits).where(eq(payheroDepositCredits.owner, owner)),
  ]);
  return [
    ...rows.map(row => ({ id: row.id, title: row.title, amount: row.amountCents / 100, type: row.type, createdAt: row.createdAt.toISOString(), isDemo })),
    ...credits.map(row => ({ id: row.depositId, title: "M-Pesa deposit approved", amount: row.amountCents / 100, type: "topup" as const, createdAt: row.createdAt.toISOString(), isDemo: false })),
    ...payheroCredits.map(row => ({ id: row.depositId, title: "M-Pesa deposit", amount: row.amountCents / 100, type: "topup" as const, createdAt: row.createdAt.toISOString(), isDemo: false })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
async function tipsFor(owner: string) {
  await ensureTipCatalogSeed();
  const owned = await db.select().from(purchases).where(eq(purchases.owner, owner));
  const purchaseByPackageId = new Map(owned.map((row) => [row.packageId, row]));
  const ownedIds = owned.map((row) => row.packageId);
  const visibleIds = [...new Set([
    ...vipTipPackageIds,
    ...ownedIds.filter((id) => id !== "free-vip"),
  ])];
  const now = new Date();
  const statusFilter = ownedIds.length
    ? or(eq(tipPackages.status, "published"), inArray(tipPackages.id, ownedIds))
    : eq(tipPackages.status, "published");
  const rows = await db.select().from(tipPackages).where(and(
    inArray(tipPackages.id, visibleIds),
    statusFilter,
  ));
  const packageOrder = new Map(vipTipPackageIds.map((id, index) => [id, index]));
  rows.sort((a, b) => (packageOrder.get(a.id) ?? 999) - (packageOrder.get(b.id) ?? 999));
  const entries = rows.length
    ? await db.select().from(tipEntries).where(inArray(tipEntries.packageId, rows.map((row) => row.id))).orderBy(tipEntries.position)
    : [];
  return rows.map((pack) => {
    const purchase = purchaseByPackageId.get(pack.id);
    const purchased = hasActiveTipAccess(purchase, pack.priceCents, now, pack.id);
    const accessExpiresAt = purchase && pack.priceCents > 0
      ? tipAccessExpiresAt(purchase.createdAt, pack.id).toISOString()
      : null;
    const metadata = vipPackageMetadata(pack.id);
    const matches = entries.filter((entry) => entry.packageId === pack.id).flatMap((entry) => {
      if (!entry.matchDate || !entry.kickoff || !entry.homeTeam || !entry.awayTeam || !entry.selection || entry.odds == null) return [];
      return [{
        matchDate: entry.matchDate,
        kickoff: entry.kickoff.slice(0, 5),
        homeTeam: entry.homeTeam,
        awayTeam: entry.awayTeam,
        selection: entry.selection,
        odds: entry.odds,
        result: entry.result,
      }];
    });
    return {
      id: pack.id,
      title: pack.title,
      description: pack.description,
      price: pack.priceCents / 100,
      priceDiamonds: Math.round(pack.priceCents / 100),
      durationDays: metadata?.durationDays ?? tipPackageDurationDays(pack.id),
      bestValue: metadata?.bestValue ?? false,
      availableForPurchase: Boolean(metadata && pack.status === "published"),
      purchased,
      accessExpiresAt,
      isSample: pack.isSample,
      matchCount: matches.length,
      totalOdds: pack.totalOdds,
      stakeLevel: pack.stakeLevel,
      matches: purchased ? matches : [],
    };
  });
}
router.get("/probet/wallet", async (req, res): Promise<void> => {
  const { owner } = await identity(req, res);
  res.json(GetWalletResponse.parse(await walletFor(owner)));
});
router.post("/probet/wallet/link", async (req, res): Promise<void> => {
  const owner = accountOwner(req);
  if (!owner) {
    res.status(401).json({ error: "Sign in to link this wallet to your account." });
    return;
  }
  const guestId = req.signedCookies?.probet_demo;
  if (typeof guestId !== "string") {
    res.json({ linked: false, message: "No guest wallet was found in this browser." });
    return;
  }
  try {
    const result = owner.startsWith("account:")
      ? await linkGuestWalletToAccount(guestId, owner)
      : await linkGuestWallet(guestId, owner.slice("user:".length));
    res.json({ ...result, balance: result.balanceCents / 100 });
  } catch (error) {
    if (error instanceof WalletLinkError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    throw error;
  }
});
router.get("/probet/transactions", async (req, res): Promise<void> => {
  const { owner, isDemo } = await identity(req, res);
  res.json(GetTransactionsResponse.parse(await transactionsFor(owner, isDemo)));
});
router.get("/probet/tips", async (req, res): Promise<void> => {
  const { owner } = await identity(req, res);
  res.json(GetTipsResponse.parse(await tipsFor(owner)));
});
router.get("/probet/referral", async (req, res): Promise<void> => {
  const accountId = req.probetAccountId;
  if (!accountId) {
    res.status(401).json({ error: "Sign in to view your invite rewards." });
    return;
  }
  let [account] = await db.select({ referralCode: accounts.referralCode })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  if (!account) {
    res.status(404).json({ error: "Account not found." });
    return;
  }
  if (!account.referralCode) {
    const [updated] = await db.update(accounts)
      .set({ referralCode: createReferralCode() })
      .where(and(eq(accounts.id, accountId), isNull(accounts.referralCode)))
      .returning({ referralCode: accounts.referralCode });
    if (updated?.referralCode) account = updated;
    else {
      const [refreshed] = await db.select({ referralCode: accounts.referralCode })
        .from(accounts)
        .where(eq(accounts.id, accountId))
        .limit(1);
      account = refreshed ?? account;
    }
  }
  if (!account.referralCode) {
    res.status(503).json({ error: "Your invite link is not ready yet. Try again shortly." });
    return;
  }
  const [totals] = await db.select({
    invitedCount: count(),
    legacyConvertedCount: sql<number>`count(*) filter (where ${referrals.rewardedAt} is not null)`,
  }).from(referrals).where(eq(referrals.referrerAccountId, accountId));
  const [commissionTotals] = await db.select({
    diamondsEarned: sql<number>`coalesce(sum(${referralCommissions.commissionDiamonds}), 0)`,
    newConvertedCount: sql<number>`count(distinct ${referrals.id}) filter (where ${referrals.rewardedAt} is null)`,
  })
    .from(referralCommissions)
    .innerJoin(referrals, eq(referralCommissions.referralId, referrals.id))
    .where(eq(referrals.referrerAccountId, accountId));
  const legacyConvertedCount = Number(totals?.legacyConvertedCount ?? 0);
  res.json(GetReferralSummaryResponse.parse({
    code: account.referralCode,
    invitedCount: Number(totals?.invitedCount ?? 0),
    convertedCount: legacyConvertedCount + Number(commissionTotals?.newConvertedCount ?? 0),
    diamondsEarned: legacyConvertedCount * REFERRAL_BONUS_DIAMONDS + Number(commissionTotals?.diamondsEarned ?? 0),
  }));
});
router.get("/probet/dashboard", async (req, res): Promise<void> => {
  const { owner, isDemo } = await identity(req, res);
  const [wallet, packages] = await Promise.all([walletFor(owner), tipsFor(owner)]);
  res.json(GetDashboardResponse.parse({ wallet, packages, recentTransactions: [], purchasedCount: packages.filter(p => p.purchased).length }));
});
router.post("/probet/deposits", rateLimit({ windowMs: 60_000, limit: 3, validate: false }), async (req, res): Promise<void> => {
  const input = CreateCashiaDepositBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Enter a KES amount from 1 to 100,000 with at most two decimal places." });
    return;
  }
  if (!cashiaStagingCheckoutEnabled()) {
    res.status(503).json({ error: "Cashia deposits are not enabled. Test checkout needs working merchant API access and explicit test-mode activation; live settlement verification is still pending." });
    return;
  }
  const { owner } = await identity(req, res);
  const requestId = randomUUID();
  const host = req.get("host");
  if (!host || !/^[a-zA-Z0-9.:[\]-]+$/.test(host)) {
    res.status(400).json({ error: "Invalid callback host." });
    return;
  }
  const origin = `${req.get("x-forwarded-proto") === "https" || req.secure ? "https" : "http"}://${host}`;
  const callback = `${origin}/wallet?deposit=${requestId}`;
  await db.insert(cashiaDeposits).values({ id: requestId, owner, amountCents: Math.round(input.data.amount * 100) });
  try {
    const session = await createCashiaStagingSession({
      requestId,
      amount: input.data.amount,
      successRedirectUrl: callback,
      errorRedirectUrl: callback,
      webhookUrl: `${origin}/api/webhooks/cashia`,
    });
    await db.update(cashiaDeposits).set({ sessionId: session.sessionId, checkoutUrl: session.url, updatedAt: new Date() }).where(eq(cashiaDeposits.id, requestId));
    res.status(201).json(CreateCashiaDepositResponse.parse({ requestId, checkoutUrl: session.url, amount: session.amount, currency: "KES", isTest: true }));
  } catch (error) {
    await db.update(cashiaDeposits).set({ status: "failed", updatedAt: new Date() }).where(eq(cashiaDeposits.id, requestId));
    if (!(error instanceof CashiaApiError)) throw error;
    res.status(error.statusCode).json({ error: error.message });
  }
});
router.get("/probet/deposits/:requestId", async (req, res): Promise<void> => {
  const params = GetCashiaDepositStatusParams.safeParse(req.params);
  if (!params.success || !/^[a-f0-9-]{36}$/.test(params.data.requestId)) {
    res.status(400).json({ error: "Invalid deposit reference." });
    return;
  }
  const { owner } = await identity(req, res);
  const [deposit] = await db.select().from(cashiaDeposits).where(and(eq(cashiaDeposits.id, params.data.requestId), eq(cashiaDeposits.owner, owner)));
  if (!deposit) { res.status(404).json({ error: "Deposit not found for this wallet." }); return; }
  // A redirect or unsigned callback is never proof of settlement. Until Cashia
  // supplies its authenticated settlement contract, requests stay uncredited.
  res.json(GetCashiaDepositStatusResponse.parse({
    requestId: deposit.id,
    status: deposit.status,
    amount: deposit.amountCents / 100,
    currency: "KES",
    message: deposit.status === "failed"
      ? "Cashia checkout could not be created. No wallet credit was added."
      : "Test checkout is awaiting verified settlement. No funds have been added.",
    balance: null,
  }));
});
router.post("/webhooks/cashia", (_req, res): void => {
  // Fail explicitly: acknowledging an unverified notification would suppress
  // provider retries and could make an unpaid deposit appear settled.
  res.status(503).json({ error: "Cashia settlement verification is not configured. No funds were credited." });
});
router.post("/probet/purchases", async (req, res): Promise<void> => {
  const input = PurchaseTipsBody.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Select a valid tip package." }); return; }
  await ensureTipCatalogSeed();
  const [pack] = await db.select().from(tipPackages).where(and(
    eq(tipPackages.id, input.data.packageId),
    eq(tipPackages.status, "published"),
  )).limit(1);
  if (!pack) { res.status(404).json({ error: "Tip package not found or no longer available." }); return; }
  const { owner, isDemo } = await identity(req, res);
  if (pack.isSample && !isDemo) { res.status(403).json({ error: "This sample package is available in the preview wallet only." }); return; }
  const accountId = req.probetAccountId;
  const result = await db.transaction(async tx => {
    // Serializes simultaneous attempts against the same wallet.
    await tx.execute(sql`SELECT owner FROM probet_wallets WHERE owner = ${owner} FOR UPDATE`);
    const prior = await tx.select().from(purchases).where(and(eq(purchases.owner, owner), eq(purchases.packageId, pack.id)));
    const now = new Date();
    if (hasActiveTipAccess(prior[0], pack.priceCents, now)) return { kind: "already-active" as const };
    const [updated] = await tx.update(wallets)
      .set({ balanceCents: sql`${wallets.balanceCents} - ${pack.priceCents}` })
      .where(and(eq(wallets.owner, owner), sql`${wallets.balanceCents} >= ${pack.priceCents}`))
      .returning({ balanceCents: wallets.balanceCents });
    if (!updated) return { kind: "insufficient" as const };
    if (prior.length) {
      await tx.update(purchases).set({ createdAt: now })
        .where(and(eq(purchases.owner, owner), eq(purchases.packageId, pack.id)));
    } else {
      await tx.insert(purchases).values({ id: randomUUID(), owner, packageId: pack.id, createdAt: now });
    }
    const purchaseTransactionId = randomUUID();
    await tx.insert(transactions).values({
      id: purchaseTransactionId,
      owner,
      title: `${pack.title} purchase`,
      type: "purchase",
      amountCents: -pack.priceCents,
    });
    let referrerRewardDiamonds = 0;
    if (accountId && pack.priceCents > 0) {
      const [referral] = await tx.select().from(referrals)
        .where(eq(referrals.referredAccountId, accountId))
        .for("update")
        .limit(1);
      const commissionDiamonds = referral ? getReferralCommissionDiamonds(pack.id) : 0;
      if (referral && referral.referrerAccountId !== accountId && commissionDiamonds > 0) {
        const referrerOwner = `account:${referral.referrerAccountId}`;
        const [affiliateAccess] = await tx.select({
          status: referralPortalAccess.status,
          requestedRole: referralPortalAccess.requestedRole,
        })
          .from(referralPortalAccess)
          .where(eq(referralPortalAccess.accountId, referral.referrerAccountId))
          .for("update")
          .limit(1);

        if (affiliateAccess?.status !== "revoked") {
          const payoutEligible = affiliateAccess?.status === "approved" && affiliateAccess.requestedRole === "referee";
          await tx.insert(referralCommissions).values({
            id: randomUUID(),
            referralId: referral.id,
            purchaseTransactionId,
            packageId: pack.id,
            packageTitle: pack.title,
            purchaseDiamonds: Math.round(pack.priceCents / 100),
            commissionDiamonds,
            payoutEligible,
          });

          if (!payoutEligible) {
            const commissionCents = commissionDiamonds * 100;
            await tx.insert(wallets).values({ owner: referrerOwner }).onConflictDoNothing();
            await tx.update(wallets)
              .set({ balanceCents: sql`${wallets.balanceCents} + ${commissionCents}` })
              .where(eq(wallets.owner, referrerOwner));
            await tx.insert(transactions).values({
              id: randomUUID(),
              owner: referrerOwner,
              title: `Referral commission · ${pack.title} · ${commissionDiamonds} Diamonds`,
              type: "referral",
              amountCents: commissionCents,
            });
          }
          referrerRewardDiamonds = commissionDiamonds;
        }
      }
    }
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.owner, owner));
    return { kind: "purchased" as const, balance: wallet.balanceCents / 100, referrerRewardDiamonds };
  });
  if (result.kind === "already-active") { res.status(409).json({ error: "You already have access to this package." }); return; }
  if (result.kind === "insufficient") { res.status(409).json({ error: "Insufficient wallet balance." }); return; }
  res.json(PurchaseTipsResponse.parse({
    success: true,
    balance: result.balance,
    packageId: pack.id,
    isDemo,
    referrerRewardDiamonds: result.referrerRewardDiamonds,
  }));
});
router.get("/probet/support/messages", async (req, res): Promise<void> => {
  const accountId = req.probetAccountId;
  if (!accountId) {
    res.status(401).json({ error: "Sign in to contact support." });
    return;
  }
  const rows = await db.select().from(supportMessages)
    .where(eq(supportMessages.accountId, accountId))
    .orderBy(desc(supportMessages.createdAt))
    .limit(300);
  res.json(GetSupportMessagesResponse.parse(rows.reverse().map((message) => ({
    id: message.id,
    accountId: message.accountId,
    senderRole: message.senderRole,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
  }))));
});
router.post("/probet/support/messages", rateLimit({ windowMs: 60_000, limit: 10, validate: false }), async (req, res): Promise<void> => {
  const accountId = req.probetAccountId;
  if (!accountId) {
    res.status(401).json({ error: "Sign in to contact support." });
    return;
  }
  const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
  const input = SendSupportMessageBody.safeParse({ content });
  if (!input.success) {
    res.status(400).json({ error: "Write a support message of up to 2,000 characters." });
    return;
  }
  const [message] = await db.insert(supportMessages).values({
    id: randomUUID(),
    accountId,
    senderRole: "user",
    content: input.data.content,
  }).returning();
  res.status(201).json(SendSupportMessageResponse.parse({
    id: message.id,
    accountId: message.accountId,
    senderRole: message.senderRole,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
  }));
});
export default router;
