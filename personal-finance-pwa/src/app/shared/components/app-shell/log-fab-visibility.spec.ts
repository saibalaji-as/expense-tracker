import { describe, it, expect } from 'vitest';
import { shouldShowLogFab, LogFabState } from './log-fab-visibility';

const base: LogFabState = {
  navigationVisible: true,
  modalOpen: false,
  url: '/monthly',
  incomeSetupPending: false,
};

describe('shouldShowLogFab', () => {
  it.each(['/daily', '/monthly', '/limits', '/finances', '/dashboard', '/settings', '/splits/abc', '/reminders'])(
    'shows on main page %s',
    (url) => {
      expect(shouldShowLogFab({ ...base, url })).toBe(true);
    },
  );

  it('shows when the URL carries a query string or hash', () => {
    expect(shouldShowLogFab({ ...base, url: '/daily?x=1#top' })).toBe(true);
  });

  it('hides when shell navigation is not visible (signed out / onboarding)', () => {
    expect(shouldShowLogFab({ ...base, navigationVisible: false })).toBe(false);
  });

  it.each(['/mode-select', '/family-setup', '/subscribe', '/join/CODE', '/auth/callback'])(
    'hides on setup/checkout route %s',
    (url) => {
      expect(shouldShowLogFab({ ...base, url })).toBe(false);
    },
  );

  it('hides while a modal is open', () => {
    expect(shouldShowLogFab({ ...base, modalOpen: true })).toBe(false);
  });

  it('hides while income onboarding is pending (the /daily income gate)', () => {
    expect(shouldShowLogFab({ ...base, incomeSetupPending: true })).toBe(false);
  });
});
