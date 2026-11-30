-- Distinguish new affiliate-wallet commissions from referral credits already
-- deposited into users' regular ProBet wallets.
ALTER TABLE probet_referral_commissions
  ADD COLUMN IF NOT EXISTS payout_eligible boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS probet_affiliate_payout_requests (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES probet_accounts(id) ON DELETE CASCADE,
  amount_diamonds integer NOT NULL CHECK (amount_diamonds > 0),
  mpesa_phone text NOT NULL,
  mpesa_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
  payment_reference text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by_account_id text REFERENCES probet_accounts(id) ON DELETE SET NULL,
  paid_at timestamptz
);

CREATE INDEX IF NOT EXISTS probet_affiliate_payout_account_requested_idx
  ON probet_affiliate_payout_requests(account_id, requested_at);

CREATE INDEX IF NOT EXISTS probet_affiliate_payout_status_requested_idx
  ON probet_affiliate_payout_requests(status, requested_at);
