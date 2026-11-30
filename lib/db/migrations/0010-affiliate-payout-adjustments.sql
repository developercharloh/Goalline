CREATE TABLE IF NOT EXISTS probet_affiliate_payout_adjustments (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES probet_accounts(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_diamonds integer NOT NULL CHECK (amount_diamonds > 0),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 200),
  created_by_admin_account_id text REFERENCES probet_accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS probet_affiliate_adjustment_account_created_idx
  ON probet_affiliate_payout_adjustments(account_id, created_at);
