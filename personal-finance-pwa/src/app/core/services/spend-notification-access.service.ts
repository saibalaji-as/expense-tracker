import { Injectable, signal, isDevMode } from '@angular/core';
import { NotificationInboxKind } from '../models/notification-inbox.model';
import { Capacitor, registerPlugin } from '@capacitor/core';

interface SpendNotificationAccessStatus {
  supported: boolean;
  permissionGranted: boolean;
  promptEnabled: boolean;
  listenerConnected?: boolean;
  manufacturer?: string;
}

export interface ParseMessageResult {
  result: 'candidate' | 'statement' | 'unrecognized';
  kind?: NotificationInboxKind;
  amount?: number;
  currency?: string;
  comment?: string;
  sourceApp?: string;
  cardLast4?: string;
}

interface SpendNotificationAccessPlugin {
  getStatus(): Promise<SpendNotificationAccessStatus>;
  setPromptEnabled(options: { enabled: boolean }): Promise<SpendNotificationAccessStatus>;
  parseMessage(options: { text: string; currency: string }): Promise<ParseMessageResult>;
  openSettings(): Promise<void>;
  openBackgroundSettings(): Promise<void>;
}

const SpendNotificationAccess = registerPlugin<SpendNotificationAccessPlugin>('SpendNotificationAccess');

@Injectable({ providedIn: 'root' })
export class SpendNotificationAccessService {
  readonly supported = signal(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android');
  readonly permissionGranted = signal(false);
  readonly promptEnabled = signal(false);
  readonly listenerConnected = signal(true);
  readonly manufacturer = signal('');
  readonly isLoading = signal(false);

  async refreshStatus(): Promise<void> {
    if (!this.supported()) return;
    this.isLoading.set(true);
    try {
      this.applyStatus(await SpendNotificationAccess.getStatus());
    } catch (error) {
      if (isDevMode()) { console.warn('[SpendNotificationAccess] Failed to read status:', error); }
    } finally {
      this.isLoading.set(false);
    }
  }

  async setPromptEnabled(enabled: boolean): Promise<void> {
    if (!this.supported()) return;
    this.isLoading.set(true);
    try {
      this.applyStatus(await SpendNotificationAccess.setPromptEnabled({ enabled }));
    } finally {
      this.isLoading.set(false);
    }
  }

  async openSettings(): Promise<void> {
    if (!this.supported()) return;
    await SpendNotificationAccess.openSettings();
  }

  /** Runs pasted/shared text through the listener's classifier (no SMS permission). */
  async parseMessage(text: string, currency: string): Promise<ParseMessageResult> {
    if (!this.supported()) return { result: 'unrecognized' };
    return SpendNotificationAccess.parseMessage({ text, currency });
  }

  /** Opens autostart/battery screens so the OS does not kill the listener (realme/ColorOS etc.). */
  async openBackgroundSettings(): Promise<void> {
    if (!this.supported()) return;
    try {
      await SpendNotificationAccess.openBackgroundSettings();
    } catch (error) {
      if (isDevMode()) { console.warn('[SpendNotificationAccess] No background settings screen:', error); }
    }
  }

  private applyStatus(status: SpendNotificationAccessStatus): void {
    this.supported.set(status.supported);
    this.permissionGranted.set(status.permissionGranted);
    this.promptEnabled.set(status.promptEnabled);
    this.listenerConnected.set(status.listenerConnected ?? true);
    this.manufacturer.set(status.manufacturer ?? '');
  }
}
