import { ChangeDetectionStrategy, Component, computed, output, signal } from '@angular/core';
import {
  LucideAngularModule,
  LucideIconProvider,
  LUCIDE_ICONS,
  Delete,
  X,
} from 'lucide-angular';
import { TranslatePipe } from '../../pipes';
import { appendKey, evaluateExpression, formatResult } from './calculator-math';

/** Height when pulled down: drag handle + display only. */
const PEEK_HEIGHT = 112;
/** Smallest height at which the keys are still comfortable to tap. */
const MIN_KEYPAD_HEIGHT = 320;
const DEFAULT_HEIGHT = 460;

interface Key {
  value: string;
  label: string;
  kind?: 'op' | 'fn' | 'equals';
  ariaKey?: string;
}

/**
 * Mobile calculator in a resizable bottom sheet. Deliberately NOT modal: no
 * backdrop, so the page behind stays visible and scrollable. Drag the top of the
 * sheet to resize it; pulled all the way down only the display remains.
 */
@Component({
  selector: 'app-calculator-sheet',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LucideAngularModule, TranslatePipe],
  providers: [
    { provide: LUCIDE_ICONS, multi: true, useValue: new LucideIconProvider({ Delete, X }) },
  ],
  host: { '(window:resize)': 'onViewportResize()' },
  styles: [`
    .sheet {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 55;
      margin: 0 auto;
      max-width: 480px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      border-radius: 24px 24px 0 0;
      background: var(--background);
      border: 1px solid color-mix(in oklab, var(--primary) 22%, var(--border));
      border-bottom: none;
      box-shadow: 0 -12px 32px -8px color-mix(in oklab, var(--primary) 35%, transparent);
      padding-bottom: env(safe-area-inset-bottom, 0px);
      transition: height 0.2s ease;
    }
    .sheet.dragging { transition: none; }

    /* touch-action: none so a drag here resizes instead of scrolling the page */
    .grab { touch-action: none; cursor: ns-resize; user-select: none; flex-shrink: 0; }

    .grip {
      width: 48px;
      height: 6px;
      border-radius: 999px;
      background: color-mix(in oklab, var(--muted-foreground) 45%, transparent);
    }

    .keypad.collapsed { visibility: hidden; }
    .keypad {
      overflow: hidden;
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      grid-auto-rows: 1fr;
      gap: 8px;
      padding: 4px 12px 12px;
    }
    .key {
      display: grid;
      place-items: center;
      min-height: 0;
      border-radius: 16px;
      font-size: 20px;
      font-weight: 600;
      background: color-mix(in oklab, var(--muted-foreground) 10%, transparent);
      -webkit-tap-highlight-color: transparent;
    }
    .key:active { transform: scale(0.94); }
    .key.op { color: var(--primary); background: color-mix(in oklab, var(--primary) 14%, transparent); }
    .key.fn { color: var(--muted-foreground); }
    .key.equals { color: #ffffff; background: var(--gradient-primary); grid-column: span 2; }
  `],
  template: `
    <section
      class="sheet"
      role="dialog"
      [attr.aria-label]="'calculator.title' | translate"
      data-testid="calculator-sheet"
      [class.dragging]="dragging()"
      [style.height.px]="height()"
    >
      <div
        class="grab"
        data-testid="calculator-grab"
        (pointerdown)="onDragStart($event)"
        (pointermove)="onDragMove($event)"
        (pointerup)="onDragEnd(true)"
        (pointercancel)="onDragEnd(false)"
      >
        <button
          type="button"
          class="mx-auto flex h-6 w-24 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="calculator-handle"
          [attr.aria-label]="'calculator.resize' | translate"
          [attr.aria-expanded]="expanded()"
          (click)="onHandleClick($event)"
        >
          <span class="grip" aria-hidden="true"></span>
        </button>

        <div class="flex items-center gap-3 px-4 pb-3">
          <button
            type="button"
            class="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="calculator-close"
            [attr.aria-label]="'calculator.close' | translate"
            (pointerdown)="$event.stopPropagation()"
            (click)="closed.emit()"
          >
            <lucide-icon name="x" class="h-5 w-5" aria-hidden="true" />
          </button>
          <div class="min-w-0 flex-1 text-right">
            <div class="h-5 truncate text-sm text-muted-foreground" data-testid="calculator-expression">{{ expressionText() }}</div>
            <output class="block truncate text-3xl font-semibold tabular-nums" data-testid="calculator-result">{{ resultText() }}</output>
          </div>
        </div>
      </div>

      <div class="keypad" [class.collapsed]="!expanded()">
        @for (key of keys; track key.value) {
          <button
            type="button"
            class="key focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            [class.op]="key.kind === 'op'"
            [class.fn]="key.kind === 'fn'"
            [class.equals]="key.kind === 'equals'"
            [attr.data-key]="key.value"
            [attr.aria-label]="key.ariaKey ? (key.ariaKey | translate) : null"
            (click)="press(key.value)"
          >
            @if (key.value === 'back') {
              <lucide-icon name="delete" class="h-5 w-5" aria-hidden="true" />
            } @else {
              {{ key.label }}
            }
          </button>
        }
      </div>
    </section>
  `,
})
export class CalculatorSheetComponent {
  readonly closed = output<void>();

  readonly keys: Key[] = [
    { value: 'clear', label: 'C', kind: 'fn', ariaKey: 'calculator.clear' },
    { value: 'back', label: '', kind: 'fn', ariaKey: 'calculator.backspace' },
    { value: '%', label: '%', kind: 'fn' },
    { value: '/', label: '÷', kind: 'op' },
    { value: '7', label: '7' },
    { value: '8', label: '8' },
    { value: '9', label: '9' },
    { value: '*', label: '×', kind: 'op' },
    { value: '4', label: '4' },
    { value: '5', label: '5' },
    { value: '6', label: '6' },
    { value: '-', label: '−', kind: 'op' },
    { value: '1', label: '1' },
    { value: '2', label: '2' },
    { value: '3', label: '3' },
    { value: '+', label: '+', kind: 'op' },
    { value: '0', label: '0' },
    { value: '.', label: '.' },
    { value: '=', label: '=', kind: 'equals' },
  ];

  private readonly expression = signal('');
  /** True right after `=`: the next digit starts a new sum. */
  private showingResult = false;

  readonly height = signal(Math.min(DEFAULT_HEIGHT, this.maxHeight()));
  readonly expanded = computed(() => this.height() > PEEK_HEIGHT);
  readonly dragging = signal(false);
  private drag: { startY: number; startHeight: number; moved: boolean; onHandle: boolean } | null =
    null;

  readonly expressionText = computed(() =>
    this.expression().replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−'),
  );

  readonly resultText = computed(() => {
    const expr = this.expression();
    if (!expr || expr === '-') return '0';
    const result = evaluateExpression(expr);
    return result === null ? '—' : formatResult(result);
  });

  press(key: string): void {
    const startsNewNumber = this.showingResult && /^[\d.]$/.test(key);
    this.showingResult = false;

    if (key === 'clear') {
      this.expression.set('');
    } else if (key === 'back') {
      this.expression.update((e) => e.slice(0, -1));
    } else if (key === '=') {
      const result = evaluateExpression(this.expression());
      if (result !== null) {
        this.expression.set(formatResult(result));
        this.showingResult = true;
      }
    } else {
      this.expression.update((e) => appendKey(startsNewNumber ? '' : e, key));
    }
  }

  onDragStart(event: PointerEvent): void {
    const onHandle = !!(event.target as Element).closest?.('[data-testid="calculator-handle"]');
    this.drag = { startY: event.clientY, startHeight: this.height(), moved: false, onHandle };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  onDragMove(event: PointerEvent): void {
    if (!this.drag) return;
    const delta = this.drag.startY - event.clientY;
    if (!this.drag.moved && Math.abs(delta) < 6) return;
    this.drag.moved = true;
    this.dragging.set(true);
    this.height.set(this.clamp(this.drag.startHeight + delta));
  }

  onDragEnd(released: boolean): void {
    if (!this.drag) return;
    const { moved, onHandle } = this.drag;
    this.drag = null;
    this.dragging.set(false);
    if (!moved) {
      // A tap: on the handle it toggles; on a pulled-down sheet it opens it.
      if (released && (onHandle || !this.expanded())) this.toggle();
      return;
    }
    // Don't rest in between, where the keys would be too squashed to use.
    const height = this.height();
    if (height < MIN_KEYPAD_HEIGHT) {
      const midpoint = (PEEK_HEIGHT + MIN_KEYPAD_HEIGHT) / 2;
      this.height.set(height < midpoint ? PEEK_HEIGHT : this.clamp(MIN_KEYPAD_HEIGHT));
    }
  }

  /** Enter / Space on the handle (pointer taps are handled in `onDragEnd`). */
  onHandleClick(event: MouseEvent): void {
    if (event.detail === 0) this.toggle();
  }

  private toggle(): void {
    this.height.set(this.expanded() ? PEEK_HEIGHT : Math.min(DEFAULT_HEIGHT, this.maxHeight()));
  }

  onViewportResize(): void {
    this.height.update((h) => this.clamp(h));
  }

  private maxHeight(): number {
    return Math.round(window.innerHeight * 0.85);
  }

  private clamp(height: number): number {
    return Math.max(PEEK_HEIGHT, Math.min(height, this.maxHeight()));
  }
}
