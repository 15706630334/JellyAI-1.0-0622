ALTER TABLE wecom_channels
  ADD COLUMN IF NOT EXISTS bot_id_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS bot_id_prefix TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bot_secret_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS bot_configured BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE wecom_channels
  ALTER COLUMN webhook_url_ciphertext DROP NOT NULL;

