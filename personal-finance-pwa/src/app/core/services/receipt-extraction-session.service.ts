import { Injectable, inject, signal, isDevMode } from '@angular/core';
import { AiReceiptExtractionService } from './ai-receipt-extraction.service';
import { CurrencyService } from './currency.service';
import { DailyDraftStorageService } from './daily-draft-storage.service';
import { I18nService } from './i18n.service';
import { ReceiptExtractionResult, ReceiptExtractionService } from './receipt-extraction.service';

interface StoredReceipt {
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
}

@Injectable({ providedIn: 'root' })
export class ReceiptExtractionSessionService {
  private readonly aiReceiptExtractionService = inject(AiReceiptExtractionService);
  private readonly receiptExtractionService = inject(ReceiptExtractionService);
  private readonly i18n = inject(I18nService);
  private readonly currencyService = inject(CurrencyService);
  private readonly draftStorage = inject(DailyDraftStorageService);

  readonly selectedFile = signal<File | null>(null);
  readonly extraction = signal<ReceiptExtractionResult | null>(null);
  readonly extractionError = signal<string | null>(null);
  readonly extractionApplied = signal(false);
  readonly extractionSource = signal<'gemini' | 'local' | null>(null);
  readonly extractionFallbackReason = signal<string | null>(null);
  readonly extracting = signal(false);

  /**
   * False for a receipt picked while editing a saved expense: edit mode does not
   * survive a reload, so that file must not come back on a new expense.
   */
  persistSelection = true;

  private runId = 0;
  private revision = 0;

  /** Loads the persisted receipt after a full reload. Does not re-run extraction. */
  async restore(): Promise<void> {
    if (this.selectedFile()) return;
    const revision = this.revision;
    const stored = await this.draftStorage.read<StoredReceipt>('receipt');
    if (!stored || revision !== this.revision) return;
    this.selectedFile.set(
      new File([stored.blob], stored.name, { type: stored.type, lastModified: stored.lastModified })
    );
  }

  clear(): void {
    this.runId += 1;
    this.revision += 1;
    this.draftStorage.remove('receipt');
    this.selectedFile.set(null);
    this.extraction.set(null);
    this.extractionError.set(null);
    this.extractionApplied.set(false);
    this.extractionSource.set(null);
    this.extractionFallbackReason.set(null);
    this.extracting.set(false);
  }

  setSelectedFile(file: File): void {
    // Extraction re-sets the file the caller just selected; don't rewrite the bytes.
    if (this.selectedFile() === file) return;
    this.revision += 1;
    this.selectedFile.set(file);
    this.persist();
  }

  /** Deletes only the disk copy; the file stays selected. */
  removePersisted(): void {
    this.draftStorage.remove('receipt');
  }

  /** Writes the selected file to disk. */
  persist(): void {
    const file = this.selectedFile();
    if (!file || !this.persistSelection) return;
    // Stored as binary (no base64) and unchanged, so the upload keeps full quality.
    const stored: StoredReceipt = {
      blob: file,
      name: file.name,
      type: file.type,
      lastModified: file.lastModified,
    };
    this.draftStorage.write('receipt', stored);
  }

  resetExtractionState(): void {
    this.extraction.set(null);
    this.extractionError.set(null);
    this.extractionApplied.set(false);
    this.extractionSource.set(null);
    this.extractionFallbackReason.set(null);
  }

  markExtractionApplied(): void {
    this.extractionApplied.set(true);
  }

  async startExtraction(file: File, categories: string[]): Promise<void> {
    const runId = ++this.runId;
    this.setSelectedFile(file);
    this.resetExtractionState();
    this.extracting.set(true);

    try {
      const extraction = await this.extractWithAiFallback(file, categories);
      if (runId !== this.runId) return;

      if (!extraction.readable) {
        this.extraction.set(null);
        this.extractionError.set(this.i18n.t('daily.receipt.smartFill.unreadable'));
        return;
      }

      this.extraction.set(extraction);
    } catch (error) {
      if (runId !== this.runId) return;
      if (isDevMode()) { console.warn('[ReceiptExtractionSession] Receipt smart extraction failed:', error); }
      this.extractionError.set(this.i18n.t('daily.receipt.smartFill.failed'));
    } finally {
      if (runId === this.runId) {
        this.extracting.set(false);
      }
    }
  }

  private async extractWithAiFallback(
    file: File,
    categories: string[]
  ): Promise<ReceiptExtractionResult> {
    const aiAttempt = await this.aiReceiptExtractionService.extractWithStatus(file, {
      locale: this.i18n.locale(),
      currency: this.currencyService.currency(),
      categories,
    });

    if (aiAttempt.extraction?.readable) {
      this.extractionSource.set('gemini');
      this.extractionFallbackReason.set(null);
      return aiAttempt.extraction;
    }

    const localExtraction = await this.receiptExtractionService.extract(file);
    this.extractionSource.set('local');
    this.extractionFallbackReason.set(aiAttempt.fallbackReason);
    return localExtraction;
  }
}
