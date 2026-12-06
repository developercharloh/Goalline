CREATE TABLE IF NOT EXISTS probet_user_wallet_adjustments (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES probet_accounts(id) ON DELETE RESTRICT,
  transaction_id text NOT NULL UNIQUE REFERENCES probet_transactions(id) ON DELETE RESTRICT,
  direction text NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 200),
  created_by_admin_account_id text NOT NULL REFERENCES probet_accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS probet_user_wallet_adjustment_account_created_idx
  ON probet_user_wallet_adjustments(account_id, created_at);
