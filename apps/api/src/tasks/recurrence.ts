import { addDays, CalendarDay, isBusinessDay, toDate } from '../deadlines/engine';

export interface RecurrenceRule {
  freq: 'diaria' | 'semanal' | 'mensal';
  interval: number;
  weekday?: number | null;
  monthDay?: number | null;
  startDate: string;
  endDate?: string | null;
  maxCount?: number | null;
  businessDaysOnly: boolean;
}

export interface Occurrence { cycleKey: string; date: string; index: number }

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/**
 * Ciclos de uma recorrência (11.06), do início até `until` (inclusive).
 * cycleKey = data nominal do ciclo (idempotência por ciclo); date = data efetiva (adiada para dia útil se exigido).
 */
export function occurrences(r: RecurrenceRule, until: string, calendar: CalendarDay[] = []): Occurrence[] {
  const out: Occurrence[] = [];
  const end = r.endDate && r.endDate < until ? r.endDate : until;
  const push = (nominal: string) => {
    if (nominal < r.startDate || nominal > end) return;
    if (r.maxCount && out.length >= r.maxCount) return;
    let date = nominal;
    if (r.businessDaysOnly) for (let g = 0; g < 60 && !isBusinessDay(date, calendar); g++) date = addDays(date, 1);
    out.push({ cycleKey: nominal, date, index: out.length });
  };
  const step = Math.max(1, r.interval);
  if (r.freq === 'diaria') {
    for (let d = r.startDate, i = 0; d <= end && i < 5000; d = addDays(d, step), i++) {
      if (r.businessDaysOnly && !isBusinessDay(d, calendar)) continue; // diária útil: pula, não acumula
      if (r.maxCount && out.length >= r.maxCount) break;
      out.push({ cycleKey: d, date: d, index: out.length });
    }
  } else if (r.freq === 'semanal') {
    const wd = r.weekday ?? toDate(r.startDate).getUTCDay();
    let d = r.startDate;
    while (toDate(d).getUTCDay() !== wd) d = addDays(d, 1);
    for (let i = 0; d <= end && i < 1000; d = addDays(d, 7 * step), i++) push(d);
  } else {
    const s = toDate(r.startDate);
    const md = r.monthDay ?? s.getUTCDate();
    for (let i = 0; i < 600; i += step) {
      const y = s.getUTCFullYear() + Math.floor((s.getUTCMonth() + i) / 12), m = (s.getUTCMonth() + i) % 12;
      const nominal = `${y}-${String(m + 1).padStart(2, '0')}-${String(Math.min(md, daysInMonth(y, m))).padStart(2, '0')}`;
      if (nominal > end) break;
      push(nominal);
    }
  }
  return out;
}
