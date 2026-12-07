import { AssetAccount } from '../models/asset-account.model';

/** Per-user (per-member) storage key. The default account is NOT shared with the family. */
export const DEFAULT_ACCOUNT_KEY_PREFIX = 'pf_default_account_v1:';

export function defaultAccountStorageKey(userKey: string): string {
  return `${DEFAULT_ACCOUNT_KEY_PREFIX}${userKey.trim().toLowerCase()}`;
}

/**
 * Resolves the current user's default account.
 * 1. the user's own choice (if it still exists and is active);
 * 2. legacy shared `isDefault` flag (initial fallback for existing data, read-only);
 * 3. first active account.
 */
export function resolveDefaultAccount<T extends Pick<AssetAccount, 'id' | 'isDefault' | 'archived'>>(
  accounts: readonly T[],
  personalId: string | null | undefined
): T | null {
  const active = accounts.filter((account) => !account.archived);
  return (
    (personalId ? active.find((account) => account.id === personalId) : undefined) ??
    active.find((account) => account.isDefault) ??
    active[0] ??
    null
  );
}
