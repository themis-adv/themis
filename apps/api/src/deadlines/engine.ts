/**
 * Motor determinístico de prazos processuais (10.02 / 10.03).
 *
 * Princípios:
 * - Função pura: mesma entrada => mesma saída; nenhuma consulta externa, nenhuma IA.
 * - Datas são "AAAA-MM-DD" (data civil, sem fuso), aritmética em UTC.
 * - Só usa feriados nacionais fixados em lei + entradas de calendário APROVADAS pelo escritório.
 * - Sem calendário aprovado do tribunal para algum ano envolvido => resultado PROVISÓRIO.
 * - Devolve memória de cálculo legível e a versão do motor, para auditoria e reprodução.
 */

export const ENGINE_VERSION = 'prazos-2026.12.1';

export const PROCEDURES = ['cpc', 'clt', 'jec', 'cpp', 'corridos'] as const;
export type Procedure = (typeof PROCEDURES)[number];
export const EVENT_TYPES = ['disponibilizacao_dje', 'publicacao', 'intimacao', 'data_inicio'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const CALENDAR_KINDS = ['feriado', 'suspensao_prazos', 'expediente_encerrado', 'calendario_conferido'] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

export interface CalendarDay {
  scope: 'tribunal' | 'comarca' | 'nacional_extra' | string;
  court?: string | null;
  locality?: string | null;
  startDate: string;
  endDate: string;
  kind: CalendarKind | string;
  description: string;
  source?: string;
}

export interface DeadlineInput {
  procedure: Procedure;
  eventType: EventType;
  eventDate: string;
  days: number;
  doubled?: boolean;
  doubledReason?: string | null;
  court?: string | null;
  locality?: string | null;
  /** CPP art. 798-A: réu preso, Lei Maria da Penha ou medida urgente — prazo corre no recesso. */
  criminalUrgent?: boolean;
  /** Somente entradas aprovadas; o chamador filtra pelo status. */
  calendar?: CalendarDay[];
}

export interface Step { date: string; text: string }
export interface DeadlineResult {
  finalDate: string;
  startDate: string;
  publicationDate: string | null;
  totalDays: number;
  unit: 'uteis' | 'corridos';
  status: 'definitivo' | 'provisorio';
  warnings: string[];
  basis: string[];
  steps: Step[];
  skipped: { date: string; reason: string }[];
  engineVersion: string;
  calendarYears: number[];
  input: Omit<DeadlineInput, 'calendar'>;
}

// ---------- datas ----------
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function toDate(s: string) {
  if (!ISO.test(s)) throw new Error(`Data inválida: ${s}`);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`Data inválida: ${s}`);
  return d;
}
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(new Date(toDate(s).getTime() + n * 86_400_000));
const weekday = (s: string) => toDate(s).getUTCDay();
export const fmtBr = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const WD = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const label = (s: string) => `${fmtBr(s)} (${WD[weekday(s)]})`;

/** Domingo de Páscoa — algoritmo de Meeus/Jones/Butcher (calendário gregoriano). */
export function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Feriados nacionais (Lei 662/1949, Lei 6.802/1980, Lei 10.607/2002, Lei 14.759/2023) + Sexta-feira Santa. */
export function nationalHolidays(year: number): Map<string, string> {
  const y = (md: string) => `${year}-${md}`;
  const m = new Map<string, string>([
    [y('01-01'), 'Confraternização Universal (Lei 662/1949)'],
    [y('04-21'), 'Tiradentes (Lei 662/1949)'],
    [y('05-01'), 'Dia do Trabalho (Lei 662/1949)'],
    [y('09-07'), 'Independência (Lei 662/1949)'],
    [y('10-12'), 'Nossa Senhora Aparecida (Lei 6.802/1980)'],
    [y('11-02'), 'Finados (Lei 662/1949)'],
    [y('11-15'), 'Proclamação da República (Lei 662/1949)'],
    [y('12-25'), 'Natal (Lei 662/1949)'],
  ]);
  if (year >= 2024) m.set(y('11-20'), 'Dia Nacional de Zumbi e da Consciência Negra (Lei 14.759/2023)');
  m.set(addDays(easter(year), -2), 'Sexta-feira Santa (feriado religioso; Lei 9.093/1995)');
  return m;
}

/**
 * Datas móveis que muitos tribunais adotam, mas que NÃO são feriado nacional.
 * Usadas só para SUGERIR entradas pendentes; valem apenas depois de aprovadas.
 */
export function movableSuggestions(year: number) {
  const e = easter(year);
  return [
    { date: addDays(e, -48), description: 'Segunda-feira de Carnaval' },
    { date: addDays(e, -47), description: 'Terça-feira de Carnaval' },
    { date: addDays(e, -46), description: 'Quarta-feira de Cinzas (verificar expediente)' },
    { date: addDays(e, -3), description: 'Quinta-feira Santa (verificar expediente)' },
    { date: addDays(e, 60), description: 'Corpus Christi' },
  ];
}

// ---------- calendário aplicável ----------
const norm = (s?: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();

function applies(c: CalendarDay, court?: string | null, locality?: string | null) {
  if (c.scope === 'nacional_extra') return true;
  if (!court || norm(c.court) !== norm(court)) return false;
  if (c.scope === 'tribunal') return true;
  if (c.scope === 'comarca') return !!locality && norm(c.locality) === norm(locality);
  return false;
}

const inRecess = (s: string) => {
  const md = s.slice(5);
  return md >= '12-20' || md <= '01-20';
};

interface Ctx {
  input: DeadlineInput;
  entries: CalendarDay[];
  holidays: Map<number, Map<string, string>>;
  recess: boolean;
  recessBasis: string;
}

/** Motivo pelo qual a data não é dia útil para o prazo, ou null se for útil. */
function nonBusinessReason(ctx: Ctx, s: string, includeRecess: boolean): string | null {
  const wd = weekday(s);
  if (wd === 0 || wd === 6) return WD[wd];
  const year = Number(s.slice(0, 4));
  if (!ctx.holidays.has(year)) ctx.holidays.set(year, nationalHolidays(year));
  const h = ctx.holidays.get(year)!.get(s);
  if (h) return `feriado nacional — ${h}`;
  for (const c of ctx.entries) {
    if (c.kind === 'calendario_conferido') continue;
    if (s >= c.startDate && s <= c.endDate) {
      const k = c.kind === 'feriado' ? 'feriado' : c.kind === 'suspensao_prazos' ? 'suspensão de prazos' : 'expediente encerrado';
      return `${k} — ${c.description}${c.source ? ` (${c.source})` : ''}`;
    }
  }
  if (includeRecess && ctx.recess && inRecess(s)) return `recesso/suspensão de prazos 20/12–20/01 (${ctx.recessBasis})`;
  return null;
}

/** Dia em que o prazo não CORRE (suspensão): para dias corridos, só suspensões, não fins de semana. */
function suspendedReason(ctx: Ctx, s: string): string | null {
  for (const c of ctx.entries) {
    if (c.kind === 'suspensao_prazos' && s >= c.startDate && s <= c.endDate) return `suspensão de prazos — ${c.description}${c.source ? ` (${c.source})` : ''}`;
  }
  if (ctx.recess && inRecess(s)) return `suspensão de prazos 20/12–20/01 (${ctx.recessBasis})`;
  return null;
}

function nextBusiness(ctx: Ctx, s: string, skipped: DeadlineResult['skipped'], includeRecess = true) {
  let d = addDays(s, 1);
  for (let guard = 0; guard < 400; guard++) {
    const r = nonBusinessReason(ctx, d, includeRecess);
    if (!r) return d;
    skipped.push({ date: d, reason: r });
    d = addDays(d, 1);
  }
  throw new Error('Calendário sem dia útil em 400 dias — verifique as suspensões cadastradas');
}

const BASIS: Record<Procedure, string[]> = {
  cpc: ['CPC art. 219 (contagem em dias úteis)', 'CPC art. 224 (exclui o dia do começo, inclui o do vencimento)', 'CPC art. 220 (suspensão de 20/12 a 20/01)'],
  clt: ['CLT art. 775 (contagem em dias úteis)', 'CLT art. 775-A (suspensão de 20/12 a 20/01)'],
  jec: ['Lei 9.099/1995 art. 12-A, incluído pela Lei 13.728/2018 (dias úteis)', 'CPC art. 220 (suspensão de 20/12 a 20/01), aplicado subsidiariamente'],
  cpp: ['CPP art. 798 (prazos contínuos; exclui o dia do começo; vencimento em dia sem expediente prorroga para o próximo dia útil)', 'Súmula 310/STF (início no primeiro dia útil seguinte)'],
  corridos: ['Contagem em dias corridos; exclui o dia do começo; vencimento em dia não útil prorroga para o próximo dia útil'],
};

export function calculateDeadline(input: DeadlineInput): DeadlineResult {
  if (!PROCEDURES.includes(input.procedure)) throw new Error('Rito/regra de contagem inválido');
  if (!EVENT_TYPES.includes(input.eventType)) throw new Error('Tipo de evento inválido');
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 365) throw new Error('Quantidade de dias deve ser inteiro entre 1 e 365');
  toDate(input.eventDate);
  if (input.doubled && !input.doubledReason?.trim()) throw new Error('Prazo em dobro exige fundamento (ex.: CPC art. 229, 180, 183 ou 186)');

  const entries = (input.calendar ?? []).filter((c) => applies(c, input.court, input.locality));
  const p = input.procedure;
  const business = p === 'cpc' || p === 'clt' || p === 'jec';
  const recess = p === 'cpp' ? !input.criminalUrgent : p !== 'corridos';
  const ctx: Ctx = {
    input, entries, holidays: new Map(), recess,
    recessBasis: p === 'clt' ? 'CLT art. 775-A' : p === 'cpp' ? 'CPP art. 798-A' : 'CPC art. 220',
  };
  const basis = [...BASIS[p]];
  if (p === 'cpp') basis.push(input.criminalUrgent ? 'CPP art. 798-A, I a III: exceção — prazo corre no recesso (réu preso, Lei Maria da Penha ou medida urgente)' : 'CPP art. 798-A (suspensão de 20/12 a 20/01)');
  const warnings: string[] = [];
  const steps: Step[] = [];
  const skipped: DeadlineResult['skipped'] = [];
  const total = input.days * (input.doubled ? 2 : 1);
  if (input.doubled) basis.push(`Prazo em dobro: ${input.doubledReason}`);

  // 1) termo inicial
  let publicationDate: string | null = null;
  let start: string;
  const ev = input.eventDate;
  if (input.eventType === 'disponibilizacao_dje') {
    publicationDate = nextBusiness(ctx, ev, skipped);
    basis.push('Lei 11.419/2006 art. 4º, §§ 3º e 4º (publicação no 1º dia útil seguinte à disponibilização; prazo começa no 1º dia útil seguinte à publicação)', 'CPC art. 224, §§ 2º e 3º');
    steps.push({ date: ev, text: `Disponibilização no DJe em ${label(ev)}` });
    steps.push({ date: publicationDate, text: `Considera-se publicada em ${label(publicationDate)} (1º dia útil seguinte)` });
    start = nextBusiness(ctx, publicationDate, skipped);
  } else if (input.eventType === 'data_inicio') {
    start = ev;
    steps.push({ date: ev, text: `Termo inicial informado manualmente: ${label(ev)}` });
    const r = business ? nonBusinessReason(ctx, ev, true) : suspendedReason(ctx, ev);
    if (r) warnings.push(`O termo inicial informado (${fmtBr(ev)}) não é dia útil para este prazo: ${r}. Confira antes de validar.`);
  } else {
    steps.push({ date: ev, text: `${input.eventType === 'publicacao' ? 'Publicação' : 'Intimação'} em ${label(ev)} (dia do começo, excluído)` });
    start = nextBusiness(ctx, ev, skipped);
  }
  if (input.eventType !== 'data_inicio') steps.push({ date: start, text: `Início da contagem: ${label(start)}` });

  // 2) contagem
  let final = start;
  if (business) {
    let count = 1;
    while (count < total) {
      final = addDays(final, 1);
      const r = nonBusinessReason(ctx, final, true);
      if (r) { skipped.push({ date: final, reason: r }); continue; }
      count++;
    }
    steps.push({ date: final, text: `${total}º dia útil: ${label(final)}` });
  } else {
    let count = 1;
    while (count < total) {
      final = addDays(final, 1);
      const r = suspendedReason(ctx, final);
      if (r) { skipped.push({ date: final, reason: r }); continue; }
      count++;
    }
    steps.push({ date: final, text: `${total}º dia corrido: ${label(final)}` });
    const r = nonBusinessReason(ctx, final, true);
    if (r) {
      skipped.push({ date: final, reason: r });
      const moved = nextBusiness(ctx, final, skipped);
      steps.push({ date: moved, text: `Vencimento em dia não útil (${r}); prorrogado para ${label(moved)}` });
      final = moved;
    }
  }
  steps.push({ date: final, text: `Vencimento calculado: ${label(final)}` });

  // 3) cobertura do calendário do tribunal
  const years = [...new Set([ev, final].flatMap((d) => [Number(d.slice(0, 4))]))];
  for (let y = years[0]; y <= years[years.length - 1]; y++) if (!years.includes(y)) years.push(y);
  years.sort();
  let status: DeadlineResult['status'] = 'definitivo';
  if (!input.court) {
    status = 'provisorio';
    warnings.push('Tribunal não informado: considerados apenas feriados nacionais. Feriados e suspensões locais podem alterar o vencimento.');
  } else {
    const missing = years.filter((y) => !entries.some((c) => c.kind === 'calendario_conferido' && c.startDate.slice(0, 4) <= String(y) && c.endDate.slice(0, 4) >= String(y)));
    if (missing.length) {
      status = 'provisorio';
      warnings.push(`Calendário do ${input.court} não aprovado para ${missing.join(', ')}: considerados apenas feriados nacionais e entradas aprovadas existentes. Cadastre e aprove o calendário forense para tornar o cálculo definitivo.`);
    }
    if (input.locality && !entries.some((c) => c.scope === 'comarca')) warnings.push(`Nenhuma entrada aprovada para a comarca ${input.locality}: feriados municipais não foram considerados.`);
  }
  if (p === 'jec') warnings.push('JEC: confirme se o tribunal aplica a suspensão do art. 220 do CPC aos Juizados (há divergência entre tribunais).');

  const { calendar: _c, ...rest } = input;
  return {
    finalDate: final, startDate: start, publicationDate, totalDays: total, unit: business ? 'uteis' : 'corridos', status,
    warnings, basis, steps, skipped: dedupe(skipped), engineVersion: ENGINE_VERSION, calendarYears: years, input: rest,
  };
}

function dedupe(s: DeadlineResult['skipped']) {
  const seen = new Set<string>();
  return s.filter((x) => (seen.has(x.date) ? false : (seen.add(x.date), true))).sort((a, b) => a.date.localeCompare(b.date));
}

/** Dias úteis (seg–sex, sem feriados nacionais) entre hoje e a data; negativo se vencido. Usado no painel de urgência. */
export function businessDaysUntil(today: string, target: string, calendar: CalendarDay[] = [], court?: string | null) {
  const ctx: Ctx = { input: {} as DeadlineInput, entries: calendar.filter((c) => applies(c, court, null)), holidays: new Map(), recess: false, recessBasis: '' };
  if (target === today) return 0;
  const sign = target > today ? 1 : -1;
  let d = today, n = 0;
  for (let guard = 0; guard < 2000 && d !== target; guard++) {
    d = addDays(d, sign);
    if (!nonBusinessReason(ctx, d, false)) n += sign;
  }
  return n;
}

/** Prazo interno de segurança: N dias úteis antes do vencimento (nunca depois dele). */
export function internalDate(final: string, businessDaysBefore: number, calendar: CalendarDay[] = [], court?: string | null) {
  const ctx: Ctx = { input: {} as DeadlineInput, entries: calendar.filter((c) => applies(c, court, null)), holidays: new Map(), recess: false, recessBasis: '' };
  let d = final, n = 0;
  while (n < businessDaysBefore) {
    d = addDays(d, -1);
    if (!nonBusinessReason(ctx, d, false)) n++;
  }
  return d;
}

/** Dia útil (seg–sex, sem feriado nacional nem entrada aprovada aplicável). */
export function isBusinessDay(date: string, calendar: CalendarDay[] = [], court?: string | null) {
  const ctx: Ctx = { input: {} as DeadlineInput, entries: calendar.filter((c) => applies(c, court, null)), holidays: new Map(), recess: false, recessBasis: '' };
  return !nonBusinessReason(ctx, date, false);
}

/** Avança N dias úteis a partir da data (N=0 => a própria data ou o próximo útil). */
export function addBusinessDays(date: string, n: number, calendar: CalendarDay[] = []) {
  let d = date;
  while (!isBusinessDay(d, calendar)) d = addDays(d, 1);
  for (let i = 0; i < n; ) {
    d = addDays(d, 1);
    if (isBusinessDay(d, calendar)) i++;
  }
  return d;
}
