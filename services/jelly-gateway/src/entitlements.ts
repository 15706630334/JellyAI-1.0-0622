import { query } from './db.js'

export const DEFAULT_ACCOUNT_SKILLS = [
  'logistics-assistant',
  'customer-service',
  'customer-followup',
] as const

export async function ensureDefaultAccountSkills(accountId: string): Promise<void> {
  for (const skillId of DEFAULT_ACCOUNT_SKILLS) {
    await query(
      `INSERT INTO skill_entitlements (account_id, skill_id, enabled)
       VALUES ($1, $2, TRUE)
       ON CONFLICT (account_id, skill_id) DO UPDATE SET enabled = TRUE, updated_at = NOW()`,
      [accountId, skillId],
    )
  }
}

