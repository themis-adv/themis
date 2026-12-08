/** Fuso padrão do escritório (datas civis de prazo/agenda). Configurável por ORG_TIMEZONE. */
export const ORG_TZ = () => process.env.ORG_TIMEZONE ?? 'America/Sao_Paulo';

/** Data civil "AAAA-MM-DD" no fuso informado. */
export function todayIso(tz = ORG_TZ(), now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export interface UrgencyRules { criticalDays: number; urgentDays: number; attentionDays: number }
export const DEFAULT_URGENCY: UrgencyRules = { criticalDays: 1, urgentDays: 3, attentionDays: 5 };

export function rulesOf(v: unknown): UrgencyRules {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<UrgencyRules>;
  return { ...DEFAULT_URGENCY, ...Object.fromEntries(Object.entries(o).filter(([, x]) => Number.isInteger(x))) };
}

export type Urgency = 'vencido' | 'critico' | 'urgente' | 'atencao' | 'normal';
/** Grau de risco por dias úteis restantes (10.06): critérios do escritório. */
export function urgencyLevel(businessDaysLeft: number, r: UrgencyRules): Urgency {
  if (businessDaysLeft < 0) return 'vencido';
  if (businessDaysLeft <= r.criticalDays) return 'critico';
  if (businessDaysLeft <= r.urgentDays) return 'urgente';
  if (businessDaysLeft <= r.attentionDays) return 'atencao';
  return 'normal';
}

/** Converte data civil + hora local ("HH:MM") de um fuso IANA para instante UTC. */
export function zonedToUtc(date: string, time: string, tz = ORG_TZ()) {
  const [h, m] = time.split(':').map(Number);
  const guess = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), h, m);
  const offset = (t: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
    const g = (k: string) => Number(p.find((x) => x.type === k)!.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - t;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t);
}

export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
