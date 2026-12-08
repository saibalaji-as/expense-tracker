import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { LocalNotificationService } from './local-notification.service';

// S-08: the Android daily reminder is the only daily reminder an Android user gets (the
// server no longer pushes it), so it must be a real daily alarm and must be re-armed
// from the saved preferences on every app start and resume.
//
// Kept apart from local-notification.service.spec.ts, which uses a relative vi.mock
// that the Angular unit-test runner cannot load. Only the plugin package is mocked here,
// and Capacitor.isNativePlatform is spied on (mocking @capacitor/core clashes with
// @capacitor/preferences, which imports it).

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    cancel: vi.fn(),
    schedule: vi.fn(),
    requestPermissions: vi.fn(),
    checkPermissions: vi.fn(),
    addListener: vi.fn(),
  },
}));

type Permission = 'granted' | 'denied' | 'prompt';

let prefs: { dailyReminderEnabled: boolean; reminderHour: number; reminderMinute: number };
let service: LocalNotificationService;

function setup(opts: { native: boolean; permission?: Permission; daily?: boolean }) {
  prefs = { dailyReminderEnabled: opts.daily ?? true, reminderHour: 21, reminderMinute: 30 };
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(opts.native);
  vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display: opts.permission ?? 'granted' } as any);
  vi.mocked(LocalNotifications.schedule).mockResolvedValue(undefined as any);
  vi.mocked(LocalNotifications.cancel).mockResolvedValue(undefined as any);
  const storage = { getNotificationPreferences: vi.fn().mockImplementation(async () => prefs) } as any;
  service = new LocalNotificationService(storage, { navigate: vi.fn() } as any, { format: (n: number) => `₹${n}` } as any);
}

const scheduled = () => vi.mocked(LocalNotifications.schedule).mock.calls[0][0].notifications[0];

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('scheduleDailyReminder (native)', () => {
  beforeEach(() => setup({ native: true }));

  // The old `at` + `repeats` + `every` form becomes a repeating alarm whose interval is
  // (first fire - now) in the Android plugin, and it ignores allowWhileIdle.
  // `on: {hour, minute}` is the daily, exact, Doze-safe form.
  it('uses on:{hour,minute} with allowWhileIdle, never at/repeats/every', async () => {
    await service.scheduleDailyReminder(7, 45);

    const schedule = scheduled().schedule!;
    expect(schedule).toEqual({ on: { hour: 7, minute: 45 }, allowWhileIdle: true });
    expect(schedule).not.toHaveProperty('at');
    expect(schedule).not.toHaveProperty('repeats');
    expect(schedule).not.toHaveProperty('every');
  });

  it('keeps the id, route and money-tip content', async () => {
    await service.scheduleDailyReminder(21, 0);

    expect(scheduled()).toMatchObject({
      id: 1,
      title: 'Spenza money tip',
      extra: { route: '/daily' },
      channelId: 'expense-reminders',
    });
  });

  it('cancels any earlier schedule under the same id first (clears the old non-daily alarm)', async () => {
    await service.scheduleDailyReminder(21, 0);

    expect(LocalNotifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
    const cancelOrder = vi.mocked(LocalNotifications.cancel).mock.invocationCallOrder[0];
    const scheduleOrder = vi.mocked(LocalNotifications.schedule).mock.invocationCallOrder[0];
    expect(cancelOrder).toBeLessThan(scheduleOrder);
  });
});

describe('ensureDailyReminderScheduled', () => {
  it('schedules the saved time when permission is granted and the daily reminder is on', async () => {
    setup({ native: true, permission: 'granted', daily: true });
    await service.ensureDailyReminderScheduled();

    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1);
    expect(scheduled().schedule).toEqual({ on: { hour: 21, minute: 30 }, allowWhileIdle: true });
  });

  it('picks up a changed time on the next call', async () => {
    setup({ native: true, permission: 'granted', daily: true });
    await service.ensureDailyReminderScheduled();
    prefs.reminderHour = 6;
    prefs.reminderMinute = 5;
    await service.ensureDailyReminderScheduled();

    const second = vi.mocked(LocalNotifications.schedule).mock.calls[1][0].notifications[0];
    expect(second.schedule).toEqual({ on: { hour: 6, minute: 5 }, allowWhileIdle: true });
  });

  it('cancels it when the daily reminder is off', async () => {
    setup({ native: true, permission: 'granted', daily: false });
    await service.ensureDailyReminderScheduled();

    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
  });

  it('cancels it when permission is denied, even if the reminder is on', async () => {
    setup({ native: true, permission: 'denied', daily: true });
    await service.ensureDailyReminderScheduled();

    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
  });

  it('does not schedule when permission has not been asked yet', async () => {
    setup({ native: true, permission: 'prompt', daily: true });
    await service.ensureDailyReminderScheduled();

    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
  });

  it('does nothing on web (the server pushes the daily reminder there)', async () => {
    setup({ native: false, permission: 'granted', daily: true });
    await service.ensureDailyReminderScheduled();

    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
    expect(LocalNotifications.cancel).not.toHaveBeenCalled();
    expect(LocalNotifications.checkPermissions).not.toHaveBeenCalled();
  });

  it('never throws, so startup and resume are not blocked by a notification problem', async () => {
    setup({ native: true, permission: 'granted', daily: true });
    vi.mocked(LocalNotifications.checkPermissions).mockRejectedValue(new Error('plugin down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(service.ensureDailyReminderScheduled()).resolves.toBeUndefined();
  });
});
