import { describe, expect, it } from 'vitest';
import { defaultAccountStorageKey, resolveDefaultAccount } from './default-account.util';

const acct = (id: string, isDefault = false, archived = false) => ({ id, isDefault, archived });

describe('resolveDefaultAccount (per-user default)', () => {
  const accounts = [acct('a'), acct('b', true), acct('c')];

  it('uses the user own choice over the shared legacy flag', () => {
    expect(resolveDefaultAccount(accounts, 'c')?.id).toBe('c');
  });

  it('two members resolve independently over the same shared accounts', () => {
    expect(resolveDefaultAccount(accounts, 'a')?.id).toBe('a');
    expect(resolveDefaultAccount(accounts, 'c')?.id).toBe('c');
  });

  it('falls back to the legacy shared isDefault until the user sets their own', () => {
    expect(resolveDefaultAccount(accounts, null)?.id).toBe('b');
  });

  it('ignores a personal id that is archived or gone, then falls back', () => {
    expect(resolveDefaultAccount([acct('a'), acct('b', true), acct('c', false, true)], 'c')?.id).toBe('b');
    expect(resolveDefaultAccount(accounts, 'zzz')?.id).toBe('b');
  });

  it('falls back to the first active account, or null', () => {
    expect(resolveDefaultAccount([acct('x', false, true), acct('y')], null)?.id).toBe('y');
    expect(resolveDefaultAccount([], 'a')).toBeNull();
  });
});

describe('defaultAccountStorageKey', () => {
  it('is scoped per user and case-insensitive', () => {
    expect(defaultAccountStorageKey(' A@x.com ')).toBe('pf_default_account_v1:a@x.com');
    expect(defaultAccountStorageKey('a@x.com')).not.toBe(defaultAccountStorageKey('b@x.com'));
  });
});
