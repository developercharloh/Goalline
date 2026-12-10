# ProBet Tips

Football-tip packages, a top-up-only wallet, a private support inbox, and transaction history, based on the user's supplied reference.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`, `SESSION_SECRET`
- `ADMIN_BOOTSTRAP_TOKEN` enables private one-time setup of the initial administrator; configure it in each environment before the first admin is created.
- Vercel production: `PAYHERO_AUTH_TOKEN` is required for M-Pesa Express; `PAYHERO_CHANNEL_ID` is optional when the account has exactly one active M-Pesa channel.
- Vercel production uses the external Neon database. Vercel deploys do not migrate its schema; apply and verify each required production schema change in Neon before deploying code that depends on it. Never point the development `db push` command at production.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

- All dashboard, wallet, tip, purchase, profile, support, and admin data requires a signed-in account. Only sign-in, sign-up, health checks, and provider callbacks remain public.
- Real accounts start at $0. Sample tip packages are never sold for real money.
- New accounts use email/password with a four-character minimum and no verification step; after sign-up, users sign in separately. Users can sign in with email or username; username, full name, phone and country are stored as unverified profile details.
- On the user site, signed-out visitors opening `/` go to sign-up; signed-in visitors go to the dashboard. The separate admin host keeps its own sign-in flow.
- Clerk remains only as an optional authenticated bridge for older accounts. Never link a legacy Clerk account by matching its email; require both the legacy session and the new account session.
- Admin roles are server-enforced. The reserved username `admin` cannot be claimed through public sign-up; public sign-up cannot set a role. Provision the first administrator through a private, secure setup.
- Vercel production serves the admin portal on `admin.probet-tips.site`; `admin-probet-tips.vercel.app` remains an alias, the user site redirects `/admin` to the custom host, and admin APIs remain role-protected.
- The affiliate portal uses `affiliate.probet-tips.site`; `referrals-probet-tips.vercel.app` remains an alias. It uses an existing ProBet user email and never creates a duplicate user account. The main admin registers affiliates from the admin portal, which immediately grants affiliate access and generates a separate password shown once; only the scrypt hash is stored. Affiliates can sign in only after registration, and the main admin can issue a replacement password or revoke access.
- The purchasable plans are Weekly VIP (100 Diamonds for 7 days), Monthly VIP (300 Diamonds for 30 days), and Monthly Correct Score (7,000 Diamonds for 30 days). One Diamond is worth KES 1; Weekly VIP is marked Best Value. Daily VIP is archived and cannot be repurchased; its purchase history and any still-active access remain intact. There is no free VIP plan.
- VIP access expires independently of login sessions. Account sessions use a rolling one-year expiry; premium expiry does not sign users out.
- Referral commissions are 25 Diamonds for Weekly and 100 for Monthly VIP or Monthly Correct Score purchases; the historical Daily VIP commission remains recorded for past purchases, but Daily VIP is no longer sold. Non-affiliate referrals retain the existing spendable-wallet credit. New commissions for active registered affiliates accrue to a separate payout balance; previously credited commissions stay in the regular wallet and are not counted again. Affiliates request whole-Diamond payouts with an M-Pesa number and registered name. Pending and approved requests reserve the balance; admins approve or reject, send approved payouts manually through M-Pesa, and record the payment reference. Main admins may add auditable, reason-required credits/debits to an affiliate payout balance; these adjustments never change commission totals or the user's regular ProBet wallet, and debits cannot exceed unreserved funds.
- Main admins can credit or debit a user's regular KES wallet from that user's profile. Debits cannot exceed the current balance; each change records the admin and reason, and appears in the user's wallet activity without changing recorded deposit totals.
- Archived legacy package rows and purchases remain stored. Existing paid access remains visible only until its original expiry; archived plans cannot be repurchased.
- Admins can add any number of matches to each VIP plan. Saving with zero matches clears the package; users see that no games are currently available, with dashboard data refreshing every 15 seconds. Admins can enter fixtures manually or configure them from keyless OpenLigaDB feeds for supported leagues. OpenLigaDB suggestions use recent completed results; optional `FOOTBALL_DATA_API_TOKEN` adds Football-Data.org fixtures, score coverage, and standings-based suggestions. Admins can enter any correct-score pair from 0:0 to 99:99; Monthly Correct Score accepts full-time correct-score picks only. Admins review predictions and odds before saving. The admin portal refreshes scores on entry and every minute while open; Won/Lost remains an administrator decision, and provider details are not shown to customers.
- Cashia remains under integration; PayHero is also being added for Safaricom M-Pesa Express while Cashia work continues. Never replace either provider without the user's request.
- PayHero STK deposits must be checked with PayHero's authenticated transaction-status API and credited idempotently; never trust a browser redirect or callback by itself.
- The Cashia staging sample uses KES while the design uses USD. Do not assume an exchange rate or send USD values as KES.
- Browser success redirects are never proof of settlement; require authenticated server verification and idempotency before crediting a wallet.
- The user does not want Replit-managed AI. An external AI provider alone does not move hosting, authentication, or the database away from Replit; confirm hosting scope before proposing a migration.

## Product

Responsive dashboard, email/password signup and login, profile management, an admin portal for profiles and VIP fixtures, package purchase confirmation and success, package-specific unlocked tips, a separately admin-registered affiliate portal with commission reporting, audited admin balance adjustments, and manual M-Pesa payout requests, wallet, transaction history, and a private support inbox. No automatic payment-provider withdrawals or bet placement.
The public ChatBase/community chat was removed; users contact staff through the private support inbox. Stored community messages are retained unless the user explicitly asks to delete them.
The Android app is a WebView wrapper that loads `https://probet-tips.site/`, so website deployments appear without an APK update. Native wrapper changes such as launcher icons require rebuilding the APK.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
