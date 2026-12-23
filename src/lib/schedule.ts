import type { AutomationSchedule } from '../types/ipc';

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** How often, in words: "Weekdays at 09:00". */
export function scheduleText(s: AutomationSchedule): string {
  if (s.every === 'hours') return s.hours === 1 ? 'Every hour' : `Every ${s.hours} hours`;
  const days = s.every === 'week' ? `${DAYS[s.day]}s` : s.every === 'day' ? 'Every day' : 'Weekdays';
  return `${days} at ${s.time}`;
}

/** A moment as people say it: "tomorrow at 09:00". */
export function whenText(ms: number, now = Date.now()): string {
  const date = new Date(ms);
  const today = new Date(now);
  const midnight = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime();
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const day = midnight(date);
  const name = day === midnight(today) ? 'today' : day === midnight(today, 1) ? 'tomorrow' : day === midnight(today, -1) ? 'yesterday' : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return `${name} at ${time}`;
}
