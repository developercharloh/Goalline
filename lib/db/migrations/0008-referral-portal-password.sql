-- Store only a scrypt hash for each affiliate portal password.
ALTER TABLE probet_referral_portal_access
  ADD COLUMN IF NOT EXISTS portal_password_hash text;
