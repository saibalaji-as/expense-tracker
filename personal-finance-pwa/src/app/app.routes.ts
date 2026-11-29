import { inject } from '@angular/core';
import { Routes, Router, CanActivateFn } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { authGuard } from './core/guards/auth.guard';
import { setupGuard } from './core/guards/setup.guard';
import { subscriptionGuard } from './core/guards/subscription.guard';

const webOnlyGuard: CanActivateFn = () => {
  if (Capacitor.isNativePlatform()) {
    return inject(Router).createUrlTree(['/settings']);
  }
  return true;
};

import { dailyDraftResolver } from './core/resolvers/daily-draft.resolver';

export const routes: Routes = [
  {
    path: 'daily',
    loadComponent: () =>
      import('./features/daily-expense/daily-expense.component').then(
        (m) => m.DailyExpenseComponent
      ),
    canActivate: [authGuard, setupGuard],
    resolve: { dailyDraft: dailyDraftResolver },
  },
  {
    path: 'monthly',
    loadComponent: () =>
      import('./features/monthly-expense/monthly-expense.component').then(
        (m) => m.MonthlyExpenseComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'limits',
    loadComponent: () =>
      import('./features/expense-limit/expense-limit.component').then(
        (m) => m.ExpenseLimitComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'finances',
    loadComponent: () =>
      import('./features/finances/finances.component').then(
        (m) => m.FinancesComponent
      ),
    canActivate: [authGuard, setupGuard, subscriptionGuard],
    data: { requiresPro: true },
  },
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./features/dashboard/dashboard.component').then(
        (m) => m.DashboardComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'settings',
    loadComponent: () =>
      import('./features/settings/settings.component').then(
        (m) => m.SettingsComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    // Public routes — no AuthGuard
    path: 'auth/callback',
    loadComponent: () =>
      import('./features/auth/auth-callback.component').then(
        (m) => m.AuthCallbackComponent
      ),
  },
  {
    path: 'privacy',
    loadComponent: () =>
      import('./features/privacy/privacy.component').then(
        (m) => m.PrivacyComponent
      ),
  },
  {
    path: 'terms',
    loadComponent: () =>
      import('./features/terms/terms.component').then(
        (m) => m.TermsComponent
      ),
  },
  {
    path: 'subscribe',
    loadComponent: () =>
      import('./features/subscribe/subscribe.component').then(
        (m) => m.SubscribeComponent
      ),
    // Public so an external browser opened by Android can redeem its one-time
    // Firebase handoff before checkout. Payment APIs still require Firebase Auth.
    canActivate: [webOnlyGuard],
  },
  {
    path: 'mode-select',
    loadComponent: () =>
      import('./features/mode-selection/mode-selection.component').then(
        (m) => m.ModeSelectionComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'family-setup',
    loadComponent: () =>
      import('./features/family-setup/family-setup.component').then(
        (m) => m.FamilySetupComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'splits',
    loadComponent: () =>
      import('./features/splits/splits-list.component').then(
        (m) => m.SplitsListComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'splits/:id',
    loadComponent: () =>
      import('./features/splits/circle-detail.component').then(
        (m) => m.CircleDetailComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    // Public Circle Link landing — the component parks the code and routes to
    // sign-in when unauthenticated (docs/circle-splits-plan.md §6).
    path: 'join/:code',
    loadComponent: () =>
      import('./features/splits/join-circle.component').then(
        (m) => m.JoinCircleComponent
      ),
  },
  {
    path: 'notifications',
    loadComponent: () =>
      import('./features/notifications/notifications.component').then(
        (m) => m.NotificationsComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'reminders',
    loadComponent: () =>
      import('./features/reminders/reminder-list.component').then(
        (m) => m.ReminderListComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    path: 'reminders/:id',
    loadComponent: () =>
      import('./features/reminders/reminder-form.component').then(
        (m) => m.ReminderFormComponent
      ),
    canActivate: [authGuard, setupGuard],
  },
  {
    // Public landing/home page — no AuthGuard. This is what a logged-out
    // visitor (or a Google OAuth reviewer/crawler) sees at the root URL.
    // Signed-in users are redirected to /daily by the component itself.
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./features/welcome/welcome.component').then(
        (m) => m.WelcomeComponent
      ),
  },
  { path: '**', redirectTo: '/daily' },
];
