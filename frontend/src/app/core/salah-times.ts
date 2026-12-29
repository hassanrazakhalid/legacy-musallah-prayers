import { PRAYER_KEYS, resolveSpecs, SalahKey, SpecPair, specsOn } from './firestore-schema';
import { AdhanOffsets, IqamahDay, SunDay, WeeklySchedule } from './masjid-parse';
import { CalcMethod, computeDay, DayTimes, PrayerLocation } from './prayer-calc';
import { Ymd, ymdKey, zonedDateTime, zonedMidnight } from './zoned-time';

/**
 * Which adhan and iqamah apply on a date. Plain functions shared by the display (PrayerStore) and
 * the calendar generator (scripts/calendar), so both always show the same times.
 */
export interface ScheduleInputs {
  location: PrayerLocation;
  method: CalcMethod;
  /** Adhan = iqamah − these minutes, for dates from the CSV schedule. */
  offsets: AdhanOffsets;
  /** The admin page's times (Firestore); null when it hasn't published all five prayers. */
  weekly: WeeklySchedule | null;
  /** The CSV iqamah schedule, keyed by ISO date. */
  schedule: ReadonlyMap<string, IqamahDay>;
  /** iqamah.ca's sunrise, Zuhr, Asr and sunset, keyed by month and day ("01-31"). */
  sun: ReadonlyMap<string, SunDay>;
}

export type DaySalah = Record<SalahKey, { adhan: Date; iqamah: Date }>;

const minutes = (n: number) => n * 60_000;

export type SunTimes = Record<keyof SunDay, Date>;

/**
 * Sunrise, Zuhr, Asr and sunset for a date: iqamah.ca's times for that month and day (whatever the
 * year; Feb 28's for Feb 29), or calculated if it has none. Sunset is the Maghrib adhan.
 */
export function publishedSun(
  inputs: Pick<ScheduleInputs, 'location' | 'sun'>,
  ymd: Ymd,
  calc: DayTimes,
): SunTimes {
  const monthDay = ymdKey(ymd).slice(5);
  const day = inputs.sun.get(monthDay) ?? (monthDay === '02-29' ? inputs.sun.get('02-28') : undefined);
  if (!day) return { sunrise: calc.sunrise, zuhr: calc.dhuhr, asr: calc.asr, sunset: calc.maghrib };
  const tz = inputs.location.timeZone;
  const at = (mins: number) => zonedDateTime(ymd, mins, tz);
  return { sunrise: at(day.sunrise), zuhr: at(day.zuhr), asr: at(day.asr), sunset: at(day.sunset) };
}

/** The same times, in minutes after local midnight. */
export function sunMinutes(inputs: Pick<ScheduleInputs, 'location' | 'sun'>, ymd: Ymd): SunDay {
  return toMinutes(publishedSun(inputs, ymd, computeDay(ymd, inputs.location)), ymd, inputs.location.timeZone);
}

function toMinutes(sun: SunTimes, ymd: Ymd, timeZone: string): SunDay {
  const midnight = zonedMidnight(ymd, timeZone).getTime();
  const mins = (d: Date) => Math.round((d.getTime() - midnight) / 60_000);
  return { sunrise: mins(sun.sunrise), zuhr: mins(sun.zuhr), asr: mins(sun.asr), sunset: mins(sun.sunset) };
}

/**
 * How the admin page sets a date's times: next week's from its effective date, otherwise this week's,
 * plus any dated +/- changes (see specsOn).
 * Null when the admin page hasn't published times (the CSV schedule is used instead).
 */
export function weeklyFor(weekly: WeeklySchedule | null, ymd: Ymd): Record<SalahKey, SpecPair> | null {
  if (!weekly) return null;
  const key = ymdKey(ymd);
  return Object.fromEntries(PRAYER_KEYS.map((k) => [k, specsOn(weekly.get(k)!, key)])) as Record<SalahKey, SpecPair>;
}

/** Adhan and iqamah for a date: the admin page's times, else the CSV (adhan = iqamah − minutes). */
export function salahFor(inputs: ScheduleInputs, ymd: Ymd, sun: SunTimes): DaySalah | null {
  const tz = inputs.location.timeZone;
  const at = (mins: number) => zonedDateTime(ymd, mins, tz);
  const weekly = weeklyFor(inputs.weekly, ymd);
  if (weekly) {
    const day = toMinutes(sun, ymd, tz);
    const entry = (k: SalahKey) => {
      const { adhan, iqamah } = resolveSpecs(weekly[k], day);
      return [k, { adhan: at(adhan), iqamah: at(iqamah) }];
    };
    return Object.fromEntries(PRAYER_KEYS.map(entry));
  }
  const day = inputs.schedule.get(ymdKey(ymd));
  if (!day) return null;
  const iqamah: Record<SalahKey, Date> = {
    fajr: at(day.fajr),
    dhuhr: at(day.dhuhr),
    asr: at(day.asr),
    maghrib: 'afterSunset' in day.maghrib ? new Date(sun.sunset.getTime() + minutes(day.maghrib.afterSunset)) : at(day.maghrib.at),
    isha: at(day.isha),
  };
  const entry = (k: SalahKey) => [k, { iqamah: iqamah[k], adhan: new Date(iqamah[k].getTime() - minutes(inputs.offsets[k])) }];
  return Object.fromEntries(PRAYER_KEYS.map(entry));
}

/** The published adhan and iqamah for a date, or null when no schedule covers it. */
export function publishedSalahOn(inputs: ScheduleInputs, ymd: Ymd): DaySalah | null {
  return salahFor(inputs, ymd, publishedSun(inputs, ymd, computeDay(ymd, inputs.location, inputs.method)));
}
