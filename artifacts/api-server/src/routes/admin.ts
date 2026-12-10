import { Router, type IRouter } from "express";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { rateLimit } from "express-rate-limit";
import { accounts, adminUserWalletAdjustments, db, referralPortalAccess, supportMessages, tipEntries, tipPackages, transactions, wallets } from "@workspace/db";
import {
  ConfigureAdminFixturesBody,
  ConfigureAdminFixturesResponse,
  UpdateAdminTipEntryResultBody,
  UpdateAdminTipEntryResultParams,
  UpdateAdminTipEntryResultResponse,
  GetAdminTipPackagesResponse,
  GetAdminUsersQueryParams,
  GetAdminUsersResponse,
  UpdateAdminTipPackageBody,
  UpdateAdminTipPackageParams,
  UpdateAdminTipPackageResponse,
  UpdateAdminUserBody,
  UpdateAdminUserParams,
  UpdateAdminUserResponse,
  GetAdminUserWalletAdjustmentsParams,
  GetAdminUserWalletAdjustmentsResponse,
  CreateAdminUserWalletAdjustmentBody,
  CreateAdminUserWalletAdjustmentParams,
  CreateAdminUserWalletAdjustmentResponse,
  GetAdminLiveScoresResponse,
  GetAdminSupportConversationsResponse,
  GetAdminSupportMessagesParams,
  GetAdminSupportMessagesResponse,
  SendAdminSupportMessageBody,
  SendAdminSupportMessageParams,
  SendAdminSupportMessageResponse,
  GetAdminReferralPortalAccessResponse,
  RegisterReferralAffiliateBody,
  RegisterReferralAffiliateResponse,
  ResetReferralAffiliatePasswordParams,
  ResetReferralAffiliatePasswordResponse,
  UpdateAdminReferralPortalAccessBody,
  UpdateAdminReferralPortalAccessParams,
  UpdateAdminReferralPortalAccessResponse,
} from "@workspace/api-zod";
import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword, publicAccount } from "../lib/account-session.js";
import { CORRECT_SCORE_PACKAGE_ID, ensureTipCatalogSeed, vipPackageMetadata, vipTipPackageIds } from "../lib/tip-catalog.js";
import { requireAdmin } from "../lib/admin-access.js";
import { calculateWalletAdjustmentBalance } from "../lib/user-wallet-adjustments.js";
import { configureUpcomingFixtures, FixtureProviderError, getFootballDataLiveScores, type FootballDataLiveScore } from "../lib/football-data.js";
import { configureOpenLigaDbFixtures, getOpenLigaDbLiveScores, type FixtureDateFilter, type MatchScoreTarget, type MatchScoreUpdate } from "../lib/openligadb.js";

const router: IRouter = Router();
const fixtureConfigureLimit = rateLimit({
  windowMs: 60_000,
  limit: 2,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Please wait before configuring fixtures again." },
});
const liveScoreRefreshLimit = rateLimit({
  windowMs: 60_000,
  limit: 2,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Please wait before refreshing scores again." },
});

class MatchSetChangedError extends Error {}

function normalizeMatch(match: { matchDate: string; kickoff: string; homeTeam: string; awayTeam: string; selection: string; odds: number }) {
  return {
    matchDate: match.matchDate,
    kickoff: match.kickoff.slice(0, 5),
    homeTeam: match.homeTeam.trim(),
    awayTeam: match.awayTeam.trim(),
    selection: match.selection.trim(),
    odds: match.odds,
  };
}

function isValidMatchDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function matchFromEntry(entry: typeof tipEntries.$inferSelect) {
  if (!entry.matchDate || !entry.kickoff || !entry.homeTeam || !entry.awayTeam || !entry.selection || entry.odds == null) return null;
  return {
    id: entry.id,
    matchDate: entry.matchDate,
    kickoff: entry.kickoff.slice(0, 5),
    homeTeam: entry.homeTeam,
    awayTeam: entry.awayTeam,
    selection: entry.selection,
    odds: entry.odds,
    result: entry.result,
  };
}

function adminPackageResponse(
  pkg: typeof tipPackages.$inferSelect,
  matches: Array<{ id: string; matchDate: string; kickoff: string; homeTeam: string; awayTeam: string; selection: string; odds: number; result: "pending" | "won" | "lost" }>,
) {
  return {
    id: pkg.id,
    title: pkg.title,
    description: pkg.description,
    price: pkg.priceCents / 100,
    priceDiamonds: Math.round(pkg.priceCents / 100),
    durationDays: vipPackageMetadata(pkg.id)?.durationDays ?? 7,
    bestValue: vipPackageMetadata(pkg.id)?.bestValue ?? false,
    status: pkg.status,
    isSample: pkg.isSample,
    matchCount: matches.length,
    totalOdds: pkg.totalOdds,
    stakeLevel: pkg.stakeLevel,
    matches,
    createdAt: pkg.createdAt.toISOString(),
    updatedAt: pkg.updatedAt.toISOString(),
  };
}

async function packagesWithEntries() {
  const packages = await db.select().from(tipPackages).where(inArray(tipPackages.id, vipTipPackageIds));
  const entries = packages.length
    ? await db.select().from(tipEntries).where(inArray(tipEntries.packageId, vipTipPackageIds)).orderBy(tipEntries.position)
    : [];
  const byId = new Map(packages.map((pkg) => [pkg.id, pkg]));
  return vipTipPackageIds.flatMap((id) => {
    const pkg = byId.get(id);
    if (!pkg) return [];
    const matches = entries.filter((entry) => entry.packageId === pkg.id)
      .map(matchFromEntry)
      .filter((match): match is NonNullable<typeof match> => match !== null);
    return [adminPackageResponse(pkg, matches)];
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string })?.code === "23505";
}

router.use("/admin", requireAdmin);

function adminReferralPortalAccessResponse(row: {
  accountId: string;
  username: string;
  fullName: string;
  email: string;
  requestedRole: "admin" | "referee";
  status: "pending" | "approved" | "revoked";
  requestedAt: Date;
  reviewedAt: Date | null;
  portalPasswordHash: string | null;
}) {
  const { portalPasswordHash, ...access } = row;
  return {
    ...access,
    hasPortalPassword: Boolean(portalPasswordHash),
    requestedAt: access.requestedAt.toISOString(),
    reviewedAt: access.reviewedAt?.toISOString() ?? null,
  };
}

router.get("/admin/referral-portal/access", async (_req, res): Promise<void> => {
  const rows = await db.select({
    accountId: referralPortalAccess.accountId,
    username: accounts.username,
    fullName: accounts.fullName,
    email: accounts.email,
    requestedRole: referralPortalAccess.requestedRole,
    status: referralPortalAccess.status,
    requestedAt: referralPortalAccess.requestedAt,
    reviewedAt: referralPortalAccess.reviewedAt,
    portalPasswordHash: referralPortalAccess.portalPasswordHash,
  }).from(referralPortalAccess)
    .innerJoin(accounts, eq(referralPortalAccess.accountId, accounts.id))
    .where(inArray(referralPortalAccess.status, ["approved", "revoked"]))
    .orderBy(desc(referralPortalAccess.requestedAt));
  const ordered = [...rows].sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())
    .map(adminReferralPortalAccessResponse);
  res.json(GetAdminReferralPortalAccessResponse.parse(ordered));
});

router.post("/admin/referral-portal/affiliates", async (req, res): Promise<void> => {
  const parsed = RegisterReferralAffiliateBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter the email address of an existing ProBet user." });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const [existingAccount] = await db.select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email))
    .limit(1);
  if (!existingAccount) {
    res.status(404).json({ error: "No ProBet user account uses that email. Ask them to create a user account first." });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [account] = await tx.select().from(accounts)
      .where(eq(accounts.id, existingAccount.id))
      .for("update")
      .limit(1);
    if (!account) return { kind: "missing" as const };

    const [current] = await tx.select().from(referralPortalAccess)
      .where(eq(referralPortalAccess.accountId, account.id))
      .for("update")
      .limit(1);
    if (current?.status === "approved" && current.portalPasswordHash) {
      return { kind: "already-registered" as const };
    }

    const generatedPassword = randomBytes(18).toString("base64url");
    const portalPasswordHash = await hashPassword(generatedPassword);
    const now = new Date();
    const accessValues = {
      requestedRole: "referee" as const,
      status: "approved" as const,
      portalPasswordHash,
      requestedAt: now,
      reviewedAt: now,
      reviewedByAccountId: req.probetAccountId ?? null,
    };
    if (current) {
      await tx.update(referralPortalAccess)
        .set(accessValues)
        .where(eq(referralPortalAccess.accountId, account.id));
    } else {
      await tx.insert(referralPortalAccess).values({
        accountId: account.id,
        ...accessValues,
      });
    }

    return {
      kind: "registered" as const,
      account,
      generatedPassword,
    };
  });

  if (result.kind === "missing") {
    res.status(404).json({ error: "ProBet user account not found." });
    return;
  }
  if (result.kind === "already-registered") {
    res.status(409).json({ error: "This user is already registered as an affiliate. Use Generate new password if needed." });
    return;
  }
  res.json(RegisterReferralAffiliateResponse.parse({
    accountId: result.account.id,
    username: result.account.username,
    fullName: result.account.fullName,
    email: result.account.email,
    generatedPassword: result.generatedPassword,
  }));
});

router.post("/admin/referral-portal/affiliates/:accountId/password", async (req, res): Promise<void> => {
  const params = ResetReferralAffiliatePasswordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Choose a valid affiliate account." });
    return;
  }
  const generatedPassword = randomBytes(18).toString("base64url");
  const portalPasswordHash = await hashPassword(generatedPassword);
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select({
      accountId: referralPortalAccess.accountId,
      status: referralPortalAccess.status,
    }).from(referralPortalAccess)
      .where(eq(referralPortalAccess.accountId, params.data.accountId))
      .for("update")
      .limit(1);
    if (!current || current.status !== "approved") return null;
    await tx.update(referralPortalAccess)
      .set({ portalPasswordHash })
      .where(eq(referralPortalAccess.accountId, current.accountId));
    const [account] = await tx.select({
      id: accounts.id,
      username: accounts.username,
      fullName: accounts.fullName,
      email: accounts.email,
    }).from(accounts)
      .where(eq(accounts.id, current.accountId))
      .limit(1);
    return account ?? null;
  });
  if (!result) {
    res.status(409).json({ error: "Register this affiliate before generating a password." });
    return;
  }
  res.json(ResetReferralAffiliatePasswordResponse.parse({
    accountId: result.id,
    username: result.username,
    fullName: result.fullName,
    email: result.email,
    generatedPassword,
  }));
});

router.patch("/admin/referral-portal/access/:accountId", async (req, res): Promise<void> => {
  const params = UpdateAdminReferralPortalAccessParams.safeParse(req.params);
  const input = UpdateAdminReferralPortalAccessBody.safeParse(req.body);
  if (!params.success || !input.success) {
    res.status(400).json({ error: "Choose a valid access update." });
    return;
  }
  const [current] = await db.select().from(referralPortalAccess)
    .where(eq(referralPortalAccess.accountId, params.data.accountId))
    .limit(1);
  if (!current) {
    res.status(404).json({ error: "Referral portal access request not found." });
    return;
  }
  if (current.status !== "approved") {
    res.status(409).json({ error: "Only approved access can be revoked." });
    return;
  }

  const [updated] = await db.update(referralPortalAccess)
    .set({
      status: "revoked",
      reviewedAt: new Date(),
      reviewedByAccountId: req.probetAccountId ?? null,
    })
    .where(eq(referralPortalAccess.accountId, params.data.accountId))
    .returning();
  const [account] = await db.select({
    username: accounts.username,
    fullName: accounts.fullName,
    email: accounts.email,
  }).from(accounts).where(eq(accounts.id, params.data.accountId)).limit(1);
  if (!updated || !account) {
    res.status(404).json({ error: "Referral portal user not found." });
    return;
  }
  res.json(UpdateAdminReferralPortalAccessResponse.parse(adminReferralPortalAccessResponse({
    accountId: updated.accountId,
    ...account,
    requestedRole: updated.requestedRole,
    status: updated.status,
    requestedAt: updated.requestedAt,
    reviewedAt: updated.reviewedAt,
    portalPasswordHash: updated.portalPasswordHash,
  })));
});

router.get("/admin/support/conversations", async (_req, res): Promise<void> => {
  const rows = await db.selectDistinctOn([supportMessages.accountId], {
    accountId: supportMessages.accountId,
    username: accounts.username,
    fullName: accounts.fullName,
    email: accounts.email,
    lastMessage: supportMessages.content,
    lastMessageRole: supportMessages.senderRole,
    lastMessageAt: supportMessages.createdAt,
  })
    .from(supportMessages)
    .innerJoin(accounts, eq(supportMessages.accountId, accounts.id))
    .orderBy(supportMessages.accountId, desc(supportMessages.createdAt));
  const conversations = rows
    .map((row) => ({ ...row, lastMessageAt: row.lastMessageAt.toISOString() }))
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  res.json(GetAdminSupportConversationsResponse.parse(conversations));
});

router.get("/admin/support/conversations/:accountId/messages", async (req, res): Promise<void> => {
  const params = GetAdminSupportMessagesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Choose a valid support conversation." });
    return;
  }
  const rows = await db.select().from(supportMessages)
    .where(eq(supportMessages.accountId, params.data.accountId))
    .orderBy(desc(supportMessages.createdAt))
    .limit(300);
  res.json(GetAdminSupportMessagesResponse.parse(rows.reverse().map((message) => ({
    id: message.id,
    accountId: message.accountId,
    senderRole: message.senderRole,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
  }))));
});

router.post("/admin/support/conversations/:accountId/messages", async (req, res): Promise<void> => {
  const params = SendAdminSupportMessageParams.safeParse(req.params);
  const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
  const input = SendAdminSupportMessageBody.safeParse({ content });
  if (!params.success || !input.success) {
    res.status(400).json({ error: "Write a support reply of up to 2,000 characters." });
    return;
  }
  const [account] = await db.select({ id: accounts.id }).from(accounts)
    .where(eq(accounts.id, params.data.accountId))
    .limit(1);
  if (!account) {
    res.status(404).json({ error: "Support conversation not found." });
    return;
  }
  const adminId = req.probetAccountId;
  if (!adminId) {
    res.status(401).json({ error: "Sign in to continue." });
    return;
  }
  const [message] = await db.insert(supportMessages).values({
    id: randomUUID(),
    accountId: account.id,
    senderRole: "admin",
    content: input.data.content,
  }).returning();
  res.status(201).json(SendAdminSupportMessageResponse.parse({
    id: message.id,
    accountId: message.accountId,
    senderRole: message.senderRole,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
  }));
});

router.get("/admin/users", async (req, res): Promise<void> => {
  const query = GetAdminUsersQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Search must be 80 characters or fewer." });
    return;
  }
  const search = (query.data.q ?? "").trim().replace(/[\\%_]/g, "\\$&");
  const filter = search
    ? or(
      ilike(accounts.email, `%${search}%`),
      ilike(accounts.username, `%${search}%`),
      ilike(accounts.fullName, `%${search}%`),
      ilike(accounts.phone, `%${search}%`),
    )
    : undefined;
  const rows = await db.select().from(accounts)
    .where(filter)
    .orderBy(desc(accounts.createdAt))
    .limit(100);
  res.json(GetAdminUsersResponse.parse(rows.map((account) => ({
    ...publicAccount(account),
    createdAt: account.createdAt.toISOString(),
  }))));
});

router.patch("/admin/users/:id", async (req, res): Promise<void> => {
  const params = UpdateAdminUserParams.safeParse(req.params);
  const input = UpdateAdminUserBody.safeParse(req.body);
  if (!params.success || !input.success) {
    res.status(400).json({ error: "Enter valid profile details." });
    return;
  }
  try {
    const [account] = await db.update(accounts).set({
      username: input.data.username.trim().toLowerCase(),
      fullName: input.data.fullName.trim(),
      phone: input.data.phone.trim(),
      country: input.data.country.trim(),
      updatedAt: new Date(),
    }).where(eq(accounts.id, params.data.id)).returning();
    if (!account) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    res.json(UpdateAdminUserResponse.parse({
      ...publicAccount(account),
      createdAt: account.createdAt.toISOString(),
    }));
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ error: "That username is already in use." });
      return;
    }
    throw error;
  }
});

router.get("/admin/users/:id/wallet-adjustments", async (req, res): Promise<void> => {
  const params = GetAdminUserWalletAdjustmentsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Choose a valid user account." });
    return;
  }
  const [account] = await db.select({ id: accounts.id, role: accounts.role })
    .from(accounts).where(eq(accounts.id, params.data.id)).limit(1);
  if (!account || account.role !== "user") {
    res.status(404).json({ error: "User account not found." });
    return;
  }

  const owner = `account:${account.id}`;
  const [[wallet], rows] = await Promise.all([
    db.select({ balanceCents: wallets.balanceCents })
      .from(wallets).where(eq(wallets.owner, owner)).limit(1),
    db.select({
      id: adminUserWalletAdjustments.id,
      accountId: adminUserWalletAdjustments.accountId,
      direction: adminUserWalletAdjustments.direction,
      amountCents: adminUserWalletAdjustments.amountCents,
      reason: adminUserWalletAdjustments.reason,
      createdByAdminAccountId: adminUserWalletAdjustments.createdByAdminAccountId,
      createdByAdminUsername: accounts.username,
      createdByAdminFullName: accounts.fullName,
      createdAt: adminUserWalletAdjustments.createdAt,
    }).from(adminUserWalletAdjustments)
      .innerJoin(accounts, eq(adminUserWalletAdjustments.createdByAdminAccountId, accounts.id))
      .where(eq(adminUserWalletAdjustments.accountId, account.id))
      .orderBy(desc(adminUserWalletAdjustments.createdAt))
      .limit(50),
  ]);
  res.json(GetAdminUserWalletAdjustmentsResponse.parse({
    accountId: account.id,
    balance: (wallet?.balanceCents ?? 0) / 100,
    currency: "KES",
    adjustments: rows.map((row) => ({
      id: row.id,
      accountId: row.accountId,
      direction: row.direction,
      amount: row.amountCents / 100,
      reason: row.reason,
      createdByAdminAccountId: row.createdByAdminAccountId,
      createdByAdminUsername: row.createdByAdminUsername,
      createdByAdminFullName: row.createdByAdminFullName,
      createdAt: row.createdAt.toISOString(),
    })),
  }));
});

router.post("/admin/users/:id/wallet-adjustments", async (req, res): Promise<void> => {
  const params = CreateAdminUserWalletAdjustmentParams.safeParse(req.params);
  const input = CreateAdminUserWalletAdjustmentBody.safeParse(req.body);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!params.success || !input.success || reason.length < 3 || reason.length > 200) {
    res.status(400).json({ error: "Enter a positive KES amount and a reason between 3 and 200 characters." });
    return;
  }
  const amountCents = Math.round(input.data.amount * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    res.status(400).json({ error: "Enter a valid amount in KES." });
    return;
  }

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM probet_accounts WHERE id = ${params.data.id} FOR UPDATE`);
    const [account] = await tx.select({ id: accounts.id, role: accounts.role })
      .from(accounts).where(eq(accounts.id, params.data.id)).limit(1);
    if (!account || account.role !== "user") return { kind: "missing" as const };

    const owner = `account:${account.id}`;
    await tx.insert(wallets).values({ owner, balanceCents: 0, isDemo: false }).onConflictDoNothing();
    await tx.execute(sql`SELECT owner FROM probet_wallets WHERE owner = ${owner} FOR UPDATE`);
    const [wallet] = await tx.select({ balanceCents: wallets.balanceCents })
      .from(wallets).where(eq(wallets.owner, owner)).limit(1);
    if (!wallet) throw new Error("User wallet could not be found.");

    const balance = calculateWalletAdjustmentBalance(
      wallet.balanceCents,
      input.data.direction,
      amountCents,
    );
    if (balance.kind !== "updated") return balance;

    const transactionId = randomUUID();
    const adjustmentId = randomUUID();
    const signedAmountCents = input.data.direction === "credit" ? amountCents : -amountCents;
    const [transaction] = await tx.insert(transactions).values({
      id: transactionId,
      owner,
      title: `Admin ${input.data.direction}: ${reason}`,
      amountCents: signedAmountCents,
      type: "admin_adjustment",
    }).returning({ createdAt: transactions.createdAt });
    const [adjustment] = await tx.insert(adminUserWalletAdjustments).values({
      id: adjustmentId,
      accountId: account.id,
      transactionId,
      direction: input.data.direction,
      amountCents,
      reason,
      createdByAdminAccountId: req.probetAccountId!,
    }).returning({ createdAt: adminUserWalletAdjustments.createdAt });
    const [updatedWallet] = await tx.update(wallets)
      .set({ balanceCents: balance.balanceCents })
      .where(eq(wallets.owner, owner))
      .returning({ balanceCents: wallets.balanceCents });
    if (!updatedWallet) throw new Error("User wallet could not be updated.");

    const [admin] = await tx.select({
      id: accounts.id,
      username: accounts.username,
      fullName: accounts.fullName,
    }).from(accounts).where(eq(accounts.id, req.probetAccountId!)).limit(1);
    if (!admin) throw new Error("Administrator account could not be found.");
    return {
      kind: "updated" as const,
      walletBalance: updatedWallet.balanceCents / 100,
      adjustment: {
        id: adjustmentId,
        accountId: account.id,
        direction: input.data.direction,
        amount: amountCents / 100,
        reason,
        createdByAdminAccountId: admin.id,
        createdByAdminUsername: admin.username,
        createdByAdminFullName: admin.fullName,
        createdAt: adjustment.createdAt.toISOString() || transaction.createdAt.toISOString(),
      },
    };
  });

  if (result.kind === "missing") {
    res.status(404).json({ error: "User account not found." });
    return;
  }
  if (result.kind === "insufficient") {
    res.status(409).json({ error: `This user has only KES ${(result.balanceCents / 100).toFixed(2)} available to debit.` });
    return;
  }
  if (result.kind === "overflow") {
    res.status(400).json({ error: "The resulting wallet balance would exceed the supported limit." });
    return;
  }
  res.status(201).json(CreateAdminUserWalletAdjustmentResponse.parse(result));
});

router.get("/admin/tip-packages", async (_req, res): Promise<void> => {
  await ensureTipCatalogSeed();
  res.json(GetAdminTipPackagesResponse.parse(await packagesWithEntries()));
});

router.get("/admin/live-scores", liveScoreRefreshLimit, async (req, res): Promise<void> => {
  await ensureTipCatalogSeed();
  const rows = await db.select().from(tipEntries)
    .where(inArray(tipEntries.packageId, vipTipPackageIds));
  const targets: MatchScoreTarget[] = rows.flatMap((entry) => {
    if (!entry.matchDate || !entry.kickoff || !entry.homeTeam || !entry.awayTeam) return [];
    return [{
      id: entry.id,
      matchDate: entry.matchDate,
      kickoff: entry.kickoff.slice(0, 5),
      homeTeam: entry.homeTeam,
      awayTeam: entry.awayTeam,
    }];
  });
  const scoreWindowStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const scoreWindowEnd = Date.now() + 14 * 24 * 60 * 60 * 1000;
  const providerTargets = targets.filter((target) => {
    const kickoffAt = Date.parse(`${target.matchDate}T${target.kickoff}:00+03:00`);
    return Number.isFinite(kickoffAt) && kickoffAt >= scoreWindowStart && kickoffAt <= scoreWindowEnd;
  });

  const openLigaPromise = getOpenLigaDbLiveScores(providerTargets).catch((error: unknown) => {
    req.log.warn({ error }, "OpenLigaDB score refresh failed");
    return new Map<string, MatchScoreUpdate>();
  });
  const token = process.env.FOOTBALL_DATA_API_TOKEN?.trim();
  const footballDataPromise: Promise<Map<string, FootballDataLiveScore>> = token
    ? getFootballDataLiveScores(token, providerTargets).catch((error: unknown) => {
        req.log.warn({ error }, "Football-Data.org score refresh failed");
        return new Map<string, FootballDataLiveScore>();
      })
    : Promise.resolve(new Map<string, FootballDataLiveScore>());
  const [openLigaScores, footballDataScores] = await Promise.all([openLigaPromise, footballDataPromise]);
  const checkedAt = new Date();
  const scores = targets.map((target) => {
    const footballDataScore = footballDataScores.get(target.id);
    const openLigaScore = openLigaScores.get(target.id);
    const liveScore = footballDataScore?.status === "live" || footballDataScore?.status === "finished"
      ? footballDataScore
      : openLigaScore ?? footballDataScore;
    const kickoffAt = Date.parse(`${target.matchDate}T${target.kickoff}:00+03:00`);
    const status = liveScore?.status
      ?? (Number.isFinite(kickoffAt) && kickoffAt > checkedAt.getTime() ? "upcoming" : "unavailable");
    return {
      tipEntryId: target.id,
      status,
      homeScore: liveScore?.homeScore ?? null,
      awayScore: liveScore?.awayScore ?? null,
      source: liveScore?.source ?? null,
      updatedAt: liveScore?.updatedAt ?? null,
    };
  });

  res.json(GetAdminLiveScoresResponse.parse({
    scores,
    checkedAt: checkedAt.toISOString(),
  }));
});

router.post("/admin/fixtures/configure", fixtureConfigureLimit, async (req, res): Promise<void> => {
  const input = ConfigureAdminFixturesBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Choose a valid fixture date or look-ahead period." });
    return;
  }
  let filter: FixtureDateFilter;
  if (input.data.mode === "date") {
    if (!input.data.matchDate || !isValidMatchDate(input.data.matchDate)) {
      res.status(400).json({ error: "Choose a valid calendar date for the fixtures." });
      return;
    }
    filter = { mode: "date", matchDate: input.data.matchDate };
  } else {
    if (!input.data.lookaheadDays) {
      res.status(400).json({ error: "Choose a fixture look-ahead between 1 and 14 days." });
      return;
    }
    filter = { mode: "lookahead", lookaheadDays: input.data.lookaheadDays };
  }
  const openLiga = await configureOpenLigaDbFixtures(filter);
  const token = process.env.FOOTBALL_DATA_API_TOKEN?.trim();
  let footballData: Awaited<ReturnType<typeof configureUpcomingFixtures>> | null = null;
  let footballDataWarning = "";
  try {
    if (token) footballData = await configureUpcomingFixtures(token, filter);
  } catch (error) {
    if (error instanceof FixtureProviderError) {
      footballDataWarning = error.message;
    } else {
      throw error;
    }
  }

  const fixtureKey = (fixture: { matchDate: string; kickoff: string; homeTeam: string; awayTeam: string }) => [
    fixture.matchDate,
    fixture.kickoff,
    fixture.homeTeam.trim().normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase(),
    fixture.awayTeam.trim().normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase(),
  ].join("|");
  const fixtures = [];
  const seenFixtures = new Set<string>();
  for (const fixture of [...(footballData?.fixtures ?? []), ...openLiga.fixtures]) {
    const key = fixtureKey(fixture);
    if (seenFixtures.has(key)) continue;
    seenFixtures.add(key);
    fixtures.push(fixture);
  }
  fixtures.sort((a, b) => `${a.matchDate} ${a.kickoff}`.localeCompare(`${b.matchDate} ${b.kickoff}`));

  const sourceNote = [
    `OpenLigaDB loaded ${openLiga.fixtures.length} upcoming fixture${openLiga.fixtures.length === 1 ? "" : "s"} from supported leagues without a token.`,
    openLiga.unavailableCompetitions.length
      ? `OpenLigaDB could not load: ${openLiga.unavailableCompetitions.join(", ")}.`
      : "",
    footballData
      ? `Football-Data.org added ${footballData.fixtures.length} fixture${footballData.fixtures.length === 1 ? "" : "s"} with optional standings-based suggestions.`
      : token
        ? `Football-Data.org was unavailable: ${footballDataWarning}`
        : "Add the optional free Football-Data.org token for wider competition coverage and standings-based suggestions.",
    "Review selections and verify odds before saving.",
  ].filter(Boolean).join(" ");

  res.json(ConfigureAdminFixturesResponse.parse({
    fixtures,
    unavailableCompetitions: footballData?.unavailableCompetitions ?? [],
    sourceNote,
  }));
});

router.patch("/admin/tip-packages/:id", async (req, res): Promise<void> => {
  const params = UpdateAdminTipPackageParams.safeParse(req.params);
  const input = UpdateAdminTipPackageBody.safeParse(req.body);
  if (!params.success || !input.success) {
    res.status(400).json({ error: "Enter valid total odds, a stake level, and complete match details." });
    return;
  }
  if (!vipTipPackageIds.includes(params.data.id)) {
    res.status(404).json({ error: "Only the three VIP packages can be managed." });
    return;
  }
  if (input.data.matches.some((match) => !isValidMatchDate(match.matchDate))) {
    res.status(400).json({ error: "Enter a real calendar date for each match." });
    return;
  }
  if (input.data.matches.some((match) => !match.homeTeam.trim() || !match.awayTeam.trim() || !match.selection.trim())) {
    res.status(400).json({ error: "Each match needs two teams and a prediction selection." });
    return;
  }
  if (params.data.id === CORRECT_SCORE_PACKAGE_ID &&
    input.data.matches.some((match) => !/^Correct score: \d{1,2}:\d{1,2}$/.test(match.selection))) {
    res.status(400).json({ error: "Monthly Correct Score accepts full-time correct-score picks only." });
    return;
  }
  const requestedIds = input.data.matches.flatMap((match) => match.id ? [match.id] : []);
  if (new Set(requestedIds).size !== requestedIds.length) {
    res.status(400).json({ error: "A match cannot appear more than once in a package." });
    return;
  }
  const now = new Date();
  let updated: { pkg: typeof tipPackages.$inferSelect; matches: Array<NonNullable<ReturnType<typeof matchFromEntry>>> } | null;
  try {
    updated = await db.transaction(async (tx) => {
      const [pkg] = await tx.update(tipPackages).set({
        totalOdds: input.data.totalOdds,
        stakeLevel: input.data.stakeLevel,
        updatedAt: now,
      }).where(eq(tipPackages.id, params.data.id)).returning();
      if (!pkg) return null;

      const existing = await tx.select().from(tipEntries).where(eq(tipEntries.packageId, pkg.id));
      const existingById = new Map(existing.map((entry) => [entry.id, entry]));
      if (requestedIds.some((id) => !existingById.has(id))) {
        throw new MatchSetChangedError("The package contains a match that no longer exists. Reload and try again.");
      }

      // Move positions out of the active range first so reordered matches never
      // collide with the package-position unique index.
      for (const [index, entry] of existing.entries()) {
        await tx.update(tipEntries).set({ position: -index - 1 }).where(eq(tipEntries.id, entry.id));
      }

      const retainedIds = new Set(requestedIds);
      const removedIds = existing.filter((entry) => !retainedIds.has(entry.id)).map((entry) => entry.id);
      if (removedIds.length) {
        await tx.delete(tipEntries).where(inArray(tipEntries.id, removedIds));
      }

      for (const [position, match] of input.data.matches.entries()) {
        const fields = { position, ...normalizeMatch(match) };
        if (match.id) {
          await tx.update(tipEntries).set(fields).where(eq(tipEntries.id, match.id));
        } else {
          await tx.insert(tipEntries).values({
            id: randomUUID(),
            packageId: pkg.id,
            ...fields,
          });
        }
      }

      const rows = await tx.select().from(tipEntries).where(eq(tipEntries.packageId, pkg.id)).orderBy(tipEntries.position);
      return {
        pkg,
        matches: rows.map(matchFromEntry).filter((match): match is NonNullable<typeof match> => match !== null),
      };
    });
  } catch (error) {
    if (error instanceof MatchSetChangedError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
  if (!updated) {
    res.status(404).json({ error: "Tip package not found." });
    return;
  }
  const response = adminPackageResponse(updated.pkg, updated.matches);
  res.json(UpdateAdminTipPackageResponse.parse(response));
});

router.patch("/admin/tip-entries/:id/result", async (req, res): Promise<void> => {
  const params = UpdateAdminTipEntryResultParams.safeParse(req.params);
  const input = UpdateAdminTipEntryResultBody.safeParse(req.body);
  if (!params.success || !input.success) {
    res.status(400).json({ error: "Choose a valid match result." });
    return;
  }
  const [entry] = await db.update(tipEntries).set({ result: input.data.result })
    .where(and(
      eq(tipEntries.id, params.data.id),
      inArray(tipEntries.packageId, vipTipPackageIds),
    ))
    .returning({ id: tipEntries.id, result: tipEntries.result });
  if (!entry) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  res.json(UpdateAdminTipEntryResultResponse.parse(entry));
});

export default router;
