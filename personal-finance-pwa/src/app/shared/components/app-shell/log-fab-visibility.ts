/** Routes that render inside the shell but are onboarding / account-setup / checkout. */
const FAB_HIDDEN_PATHS = ['/mode-select', '/family-setup', '/subscribe', '/join', '/auth'];

export interface LogFabState {
  /** Shell navigation is visible (signed in and onboarding complete). */
  navigationVisible: boolean;
  /** Any dialog (`aria-modal="true"`) is currently open. */
  modalOpen: boolean;
  /** Current router URL, with or without query/hash. */
  url: string;
  /** The income gate would redirect /daily to onboarding. */
  incomeSetupPending: boolean;
}

/**
 * Whether the mobile floating "Log expense" (+) button should show.
 * The +button is only a shortcut to /daily, so it follows that route's gates:
 * signed in, mode chosen, income set.
 */
export function shouldShowLogFab(state: LogFabState): boolean {
  if (!state.navigationVisible || state.modalOpen || state.incomeSetupPending) return false;
  const path = state.url.split('?')[0].split('#')[0];
  return !FAB_HIDDEN_PATHS.some((p) => path === p || path.startsWith(p + '/'));
}
