import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { TimeField } from './time-field';

type Kind = 'clock' | 'sunrise-' | 'sunrise+' | 'sunset-' | 'sunset+' | 'adhan+' | 'zuhr' | 'asr';

const ADHAN_MINUTES = 10;

/**
 * A time that's either fixed (a TimeField) or a number of minutes before/after sunrise, sunset or
 * the adhan, or iqamah.ca's Zuhr or Asr time. The value is "HH:mm" or a rule such as "sunset+90" (see parseSpec); minutes that can't
 * be read are kept as typed so the form's validation flags them.
 */
@Component({
  selector: 'app-rule-field',
  imports: [TimeField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <select
      (change)="setKind($any($event.target).value)"
      [attr.aria-label]="label() + ', how it is set'"
    >
      @for (o of options(); track o.kind) {
        <option [value]="o.kind" [selected]="o.kind === kind()">{{ o.text }}</option>
      }
    </select>
    @if (kind() === 'clock') {
      <app-time-field
        [(value)]="value"
        [invalid]="invalid()"
        [label]="label()"
        [defaultAmPm]="defaultAmPm()"
      />
    } @else {
      @if (showMinutes()) {
        <span class="minutes">
          <input
            type="text"
            inputmode="numeric"
            [value]="minutes()"
            [class.invalid]="invalid()"
            (change)="setMinutes($any($event.target).value.trim())"
            [attr.aria-label]="label() + ', minutes'"
          />
          min
        </span>
      }
      @if (resolved()) {
        <span class="resolved">{{ resolvedOn() }}: {{ resolvedText() }}</span>
      }
    }
  `,
  styles: `
    :host {
      display: inline-grid;
      gap: 0.25rem;
      justify-items: start;
    }
    :host > select {
      font: inherit;
      font-size: 0.8125rem;
      color: inherit;
      padding: 0.25rem;
      border-radius: 0.5rem;
      border: 1px solid rgba(199, 212, 255, 0.18);
      background: rgba(255, 255, 255, 0.06);
      color-scheme: dark;
    }
    .minutes {
      white-space: nowrap;
    }
    :host .minutes input {
      width: 4rem;
      min-width: 0;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .resolved {
      font-size: 0.75rem;
      opacity: 0.7;
      white-space: nowrap;
    }
  `,
})
export class RuleField {
  /** "HH:mm", a rule ("sunrise-90"), or ''. */
  readonly value = model('');
  readonly label = input('');
  readonly invalid = input(false);
  readonly defaultAmPm = input<'AM' | 'PM'>('PM');
  /** Minutes to start with when sunrise or sunset is picked. */
  readonly sunMinutes = input(90);
  /** Offer iqamah.ca's time for this prayer. */
  readonly published = input<'' | 'zuhr' | 'asr'>('');
  /** Offer "After adhan" (for an iqamah). */
  readonly canFollowAdhan = input(false);
  /** What the rule comes to ("HH:mm") on the day named by `resolvedOn`. */
  readonly resolved = input('');
  readonly resolvedOn = input('');

  protected readonly options = computed(() => {
    const all: { kind: Kind; text: string }[] = [
      { kind: 'clock', text: 'Fixed time' },
      { kind: 'sunrise-', text: 'Before sunrise' },
      { kind: 'sunrise+', text: 'After sunrise' },
      { kind: 'sunset-', text: 'Before sunset' },
      { kind: 'sunset+', text: 'After sunset' },
      { kind: 'adhan+', text: 'After adhan' },
    ];
    const published = this.published();
    if (published) all.splice(1, 0, { kind: published, text: 'iqamah.ca' });
    return this.canFollowAdhan() ? all : all.filter((o) => o.kind !== 'adhan+');
  });

  protected readonly kind = computed(
    () =>
      (this.value().match(/^(?:zuhr|asr)(?=[+-])|^(?:sunrise|sunset|adhan)[+-]/)?.[0] ??
        'clock') as Kind,
  );
  protected readonly minutes = computed(() => this.value().slice(this.kind().length));
  /** iqamah.ca's time is used as is; minutes only appear once a ± column has moved it. */
  protected readonly showMinutes = computed(
    () => !['zuhr', 'asr'].includes(this.kind()) || this.minutes() !== '+0',
  );
  protected readonly resolvedText = computed(() => {
    const [h, m] = this.resolved().split(':');
    return `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'AM' : 'PM'}`;
  });

  protected setMinutes(text: string): void {
    const kind = this.kind();
    const signed = (kind === 'zuhr' || kind === 'asr') && !/^[+-]/.test(text) ? `+${text}` : text;
    this.value.set(kind + signed);
  }

  protected setKind(kind: Kind): void {
    const was = this.kind();
    // Switching back to a fixed time starts from what the rule comes to.
    if (kind === 'clock') return this.value.set(this.resolved());
    if (kind === 'zuhr' || kind === 'asr') return this.value.set(`${kind}+0`);
    const sameBase =
      was !== 'zuhr' &&
      was !== 'asr' &&
      was !== 'clock' &&
      (was === 'adhan+') === (kind === 'adhan+');
    this.value.set(
      kind + (sameBase ? this.minutes() : kind === 'adhan+' ? ADHAN_MINUTES : this.sunMinutes()),
    );
  }
}
