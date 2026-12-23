import type { AutomationSchedule } from '../types/ipc';
import { msg, tr, trn } from './i18n.ts';

export const DAYS = [msg('Sunday'), msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday')];
const ON_DAYS = [msg('Sundays'), msg('Mondays'), msg('Tuesdays'), msg('Wednesdays'), msg('Thursdays'), msg('Fridays'), msg('Saturdays')];
const MONTHS = [msg('January'), msg('February'), msg('March'), msg('April'), msg('May'), msg('June'), msg('July'), msg('August'), msg('September'), msg('October'), msg('November'), msg('December')];

/** How often, in words: "Weekdays at 09:00". */
export function scheduleText(s: AutomationSchedule): string {
  if (s.every === 'hours') return s.hours === 1 ? tr('Every hour') : trn(s.hours, 'Every {n} hour', 'Every {n} hours');
  const days = s.every === 'week' ? tr(ON_DAYS[s.day]) : s.every === 'day' ? tr('Every day') : tr('Weekdays');
  return tr('{days} at {time}', { days, time: s.time });
}

/** A moment as people say it: "tomorrow at 09:00". */
export function whenText(ms: number, now = Date.now()): string {
  const date = new Date(ms);
  const today = new Date(now);
  const midnight = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime();
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const day = midnight(date);
  const name = day === midnight(today) ? tr('today') : day === midnight(today, 1) ? tr('tomorrow') : day === midnight(today, -1) ? tr('yesterday') : tr('{date} {month}', { date: date.getDate(), month: tr(MONTHS[date.getMonth()]) });
  return tr('{day} at {time}', { day: name, time });
}
