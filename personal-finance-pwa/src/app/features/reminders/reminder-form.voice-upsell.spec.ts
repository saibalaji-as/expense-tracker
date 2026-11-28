// P-09: a free user using voice on the reminder form must see a Pro upsell, not a raw HTTP 403.
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../assets/i18n/en.json';
import hi from '../../../assets/i18n/hi.json';
import ta from '../../../assets/i18n/ta.json';
import { AiSettingsService } from '../../core/services/ai-settings.service';
import { AuthService } from '../../core/services/auth.service';
import { GoogleMapsLoaderService } from '../../core/services/google-maps-loader.service';
import { I18nService } from '../../core/services/i18n.service';
import { ReminderService } from '../../core/services/reminder.service';
import { SubscriptionService } from '../../core/services/subscription.service';
import { UserFeedbackService } from '../../core/services/user-feedback.service';
import { ReminderFormComponent } from './reminder-form.component';

const TRANSCRIPT = 'Remind me to buy groceries tomorrow evening';
const strings = en as Record<string, string>;

interface Scenario {
  isPro: boolean;
  provider: 'hosted' | 'user-key';
  status?: number; // omitted = network failure
}

async function speak({ isPro, provider, status }: Scenario) {
  vi.stubGlobal(
    'fetch',
    status === undefined
      ? vi.fn().mockRejectedValue(new Error('offline'))
      : vi.fn().mockResolvedValue(new Response('{"error":"nope"}', { status })),
  );
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const navigate = vi.fn();

  TestBed.configureTestingModule({
    providers: [
      {
        provide: AiSettingsService,
        useValue: {
          load: async () => undefined,
          isDisabled: () => false,
          isHosted: () => provider === 'hosted',
          getActiveGeminiKey: async () => (provider === 'user-key' ? 'test-key' : null),
        },
      },
      { provide: AuthService, useValue: { getFirebaseIdToken: async () => 'test-token' } },
      { provide: SubscriptionService, useValue: { isPro: () => isPro } },
      { provide: I18nService, useValue: { t: (key: string) => strings[key] ?? key } },
      { provide: ReminderService, useValue: {} },
      { provide: GoogleMapsLoaderService, useValue: { isConfigured: () => false } },
      { provide: Router, useValue: { navigate } },
      { provide: ActivatedRoute, useValue: {} },
    ],
  });

  const component = TestBed.runInInjectionContext(() => new ReminderFormComponent());
  await (component as unknown as { applyVoiceTranscript(t: string): Promise<void> })
    .applyVoiceTranscript(TRANSCRIPT);

  return { component, navigate, toast: TestBed.inject(UserFeedbackService).message()! };
}

describe('ReminderFormComponent voice input on HTTP errors (P-09)', () => {
  afterEach(() => {
    TestBed.inject(UserFeedbackService).dismiss();
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows a free hosted user a Pro upsell on 403 and keeps the transcript', async () => {
    const { component, navigate, toast } = await speak({ isPro: false, provider: 'hosted', status: 403 });

    expect(`${toast.title} ${toast.detail}`).not.toMatch(/403|HTTP|failed|couldn't/i);
    expect(toast.tone).toBe('info');
    expect(toast.title).toBe(strings['reminders.form.voice.proRequiredTitle']);
    expect(toast.detail).toBe(strings['reminders.form.voice.proRequiredDetail']);
    expect(component.form.value.title).toBe(TRANSCRIPT);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('has the upsell strings in every supported language', () => {
    for (const dictionary of [en, hi, ta] as Array<Record<string, string>>) {
      expect(dictionary['reminders.form.voice.proRequiredTitle']).toBeTruthy();
      expect(dictionary['reminders.form.voice.proRequiredDetail']).toBeTruthy();
    }
  });

  const unchanged: Array<[string, Scenario, string]> = [
    ['Pro hosted 403', { isPro: true, provider: 'hosted', status: 403 }, 'AI reminder parsing failed (HTTP 403).'],
    ['free BYOK 403', { isPro: false, provider: 'user-key', status: 403 }, 'AI reminder parsing failed (HTTP 403).'],
    ['Pro BYOK 403', { isPro: true, provider: 'user-key', status: 403 }, 'AI reminder parsing failed (HTTP 403).'],
    ['free hosted 500', { isPro: false, provider: 'hosted', status: 500 }, 'AI reminder parsing failed (HTTP 500).'],
    ['free hosted 502', { isPro: false, provider: 'hosted', status: 502 }, 'AI reminder parsing failed (HTTP 502).'],
    ['free hosted network error', { isPro: false, provider: 'hosted' }, 'Could not reach AI reminder parsing service.'],
  ];

  it.each(unchanged)('keeps the existing fallback message for %s', async (_name, scenario, reason) => {
    const { component, toast } = await speak(scenario);

    expect(toast.title).toBe(strings['reminders.form.voice.fallback']);
    expect(toast.detail).toBe(reason);
    expect(component.form.value.title).toBe(TRANSCRIPT);
  });
});
