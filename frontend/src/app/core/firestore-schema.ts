/**
 * Firestore layout. Times are 24-hour local clock strings ("05:40", "13:30") in the masjid's time zone.
 *
 *   prayers/{fajr|dhuhr|asr|maghrib|isha}  PrayerDoc   (incl. dated +/- minute changes)
 *   jumuah/{auto id}                       JumuahDoc   (sorted by `order`)
 *   users/{auth uid}                       UserDoc     (role 'admin' may edit; managed in the Firebase console)
 */

export const PRAYERS = 'prayers';
export const JUMUAH = 'jumuah';
export const USERS = 'users';

export const PRAYER_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type SalahKey = (typeof PRAYER_KEYS)[number];

export const PRAYER_NAMES: Record<SalahKey, string> = {
  fajr: 'Fajr',
  dhuhr: 'Zuhr',
  asr: 'Asr',
  maghrib: 'Maghrib',
  isha: 'Isha',
};

export interface TimePair {
  adhan: string;
  iqamah: string;
  /**
   * Set when the time changes daily: "sunrise-90", "sunset+90", iqamah.ca's "zuhr+0" or "asr+0",
   * or (iqamah only) "adhan+10".
   * The clock time beside it is then only what it worked out to when saved.
   */
  adhanRule?: string;
  iqamahRule?: string;
}

/**
 * Written with every prayer. An admin page left open from an older release drops fields it doesn't
 * know when it saves, so the security rules refuse prayers with a lower number. When adding a field
 * to PrayerDoc, raise this, publish the site, then raise it in firestore.rules.
 */
export const PRAYER_FORMAT = 2;

export interface PrayerDoc {
  format: number;
  order: number;
  name: string;
  /** This week's times. */
  current: TimePair;
  /** Next week's times and the date (YYYY-MM-DD) they take effect; null when nothing is scheduled. */
  next: (TimePair & { effectiveDate: string }) | null;
  /** Shift adhan and iqamah by `minutes` from `date` on (cumulative). Missing or empty: none. */
  adjustments?: Adjustment[];
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface Adjustment {
  /** YYYY-MM-DD */
  date: string;
  /** e.g. 10 or -15 */
  minutes: number;
}

export interface JumuahDoc {
  order: number;
  name: string;
  adhan: string;
  /** Empty when there's no separate khutbah time. */
  khutbah: string | null;
  iqamah: string;
  location: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface UserDoc {
  email: string;
  name?: string;
  role: 'admin' | string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isHhmm = (v: unknown): v is string => typeof v === 'string' && HHMM.test(v);
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

export const isAdjustment = (a: unknown): a is Adjustment =>
  !!a &&
  isIsoDate((a as Adjustment).date) &&
  Number.isInteger((a as Adjustment).minutes) &&
  Math.abs((a as Adjustment).minutes) <= 720;

/**
 * How a time is set: `minutes` after midnight ('clock'), or after sunrise, iqamah.ca's Zuhr or Asr,
 * sunset, or the prayer's own adhan (negative = before).
 */
export interface TimeSpec {
  from: 'clock' | 'sunrise' | 'zuhr' | 'asr' | 'sunset' | 'adhan';
  minutes: number;
}
export interface SpecPair {
  adhan: TimeSpec;
  iqamah: TimeSpec;
}

/** "05:40", "sunrise-90", "zuhr+0", "adhan+10", ... → TimeSpec; null if it's none of these. */
export function parseSpec(v: unknown): TimeSpec | null {
  if (isHhmm(v)) return { from: 'clock', minutes: hhmmToMinutes(v) };
  const m = typeof v === 'string' ? v.match(/^(sunrise|zuhr|asr|sunset|adhan)([+-]\d{1,3})$/) : null;
  return m && { from: m[1] as TimeSpec['from'], minutes: Number(m[2]) || 0 };
}

export const formatSpec = ({ from, minutes }: TimeSpec): string =>
  from === 'clock' ? minutesToHhmm(minutes) : `${from}${minutes < 0 ? '-' : '+'}${Math.abs(minutes)}`;

/** A Firestore adhan/iqamah pair as specs: each one's rule if it has a readable one, else its clock time. */
export function specsOf(v: unknown): SpecPair | null {
  const p = v as Partial<Record<keyof TimePair, unknown>> | null | undefined;
  const adhanRule = parseSpec(p?.adhanRule);
  const adhan = adhanRule && adhanRule.from !== 'adhan' ? adhanRule : isHhmm(p?.adhan) ? parseSpec(p.adhan) : null;
  const iqamah = parseSpec(p?.iqamahRule) ?? (isHhmm(p?.iqamah) ? parseSpec(p.iqamah) : null);
  return adhan && iqamah && { adhan, iqamah };
}

/** One prayer's schedule. */
export interface PrayerSchedule {
  current: SpecPair;
  next: (SpecPair & { effectiveDate: string }) | null;
  adjustments: Adjustment[];
}

/**
 * How the adhan and iqamah are set on `date` (YYYY-MM-DD): next week's times from their start date,
 * otherwise this week's; plus every +/- change dated on or before `date`. Next week's times are
 * exactly as entered, so only changes on or after its start date apply on top of them.
 * Used by both the display and the admin page, so they always agree.
 */
export function specsOn(p: PrayerSchedule, date: string): SpecPair {
  const useNext = !!p.next && p.next.effectiveDate <= date;
  const base = useNext ? p.next! : p.current;
  const from = useNext ? p.next!.effectiveDate : '';
  const shift = p.adjustments
    .filter((a) => a.date >= from && a.date <= date)
    .reduce((sum, a) => sum + a.minutes, 0);
  const move = ({ from, minutes }: TimeSpec): TimeSpec => {
    if (from === 'adhan') return { from, minutes }; // Moves with the adhan already.
    const m = minutes + shift;
    return { from, minutes: from === 'clock' ? ((m % 1440) + 1440) % 1440 : m };
  };
  return { adhan: move(base.adhan), iqamah: move(base.iqamah) };
}

/** The clock times (minutes after midnight) of a pair on a day with these sun times. */
export function resolveSpecs(
  p: SpecPair,
  sun: Record<'sunrise' | 'zuhr' | 'asr' | 'sunset', number>,
): { adhan: number; iqamah: number } {
  const at = { ...sun, clock: 0 };
  const adhan = p.adhan.minutes + (p.adhan.from === 'adhan' ? 0 : at[p.adhan.from]);
  return { adhan, iqamah: p.iqamah.minutes + (p.iqamah.from === 'adhan' ? adhan : at[p.iqamah.from]) };
}

/** "05:40" → 340. */
export const hhmmToMinutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));

/** 340 → "05:40" (wraps around midnight). */
export function minutesToHhmm(mins: number): string {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
