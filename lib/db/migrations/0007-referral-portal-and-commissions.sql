-- Add role-approval access and an idempotent per-purchase referral commission ledger.
CREATE TABLE IF NOT EXISTS probet_referral_portal_access (
  account_id text PRIMARY KEY REFERENCES probet_accounts(id) ON DELETE CASCADE,
  requested_role text NOT NULL CHECK (requested_role IN ('admin', 'referee')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'revoked')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by_account_id text REFERENCES probet_accounts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS probet_referral_portal_access_status_requested_idx
  ON probet_referral_portal_access (status, requested_at);

CREATE TABLE IF NOT EXISTS probet_referral_commissions (
  id text PRIMARY KEY,
  referral_id text NOT NULL REFERENCES probet_referrals(id) ON DELETE CASCADE,
  purchase_transaction_id text NOT NULL REFERENCES probet_transactions(id),
  package_id text NOT NULL,
  package_title text NOT NULL,
  purchase_diamonds integer NOT NULL CHECK (purchase_diamonds > 0),
  commission_diamonds integer NOT NULL CHECK (commission_diamonds > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS probet_referral_commission_purchase_unique
  ON probet_referral_commissions (purchase_transaction_id);

CREATE INDEX IF NOT EXISTS probet_referral_commission_referral_created_idx
  ON probet_referral_commissions (referral_id, created_at);
