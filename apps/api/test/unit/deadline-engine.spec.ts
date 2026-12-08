import { businessDaysUntil, calculateDeadline, CalendarDay, easter, internalDate, nationalHolidays } from '../../src/deadlines/engine';

const tjsp = (year: number): CalendarDay => ({ scope: 'tribunal', court: 'TJSP', startDate: `${year}-01-01`, endDate: `${year}-12-31`, kind: 'calendario_conferido', description: `Calendário ${year} conferido`, source: 'Provimento CSM' });

describe('motor de prazos — base', () => {
  it('calcula a Páscoa', () => {
    expect([2024, 2025, 2026, 2027].map(easter)).toEqual(['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28']);
  });

  it('inclui feriados nacionais, Consciência Negra só a partir de 2024 e Sexta-feira Santa', () => {
    expect(nationalHolidays(2026).has('2026-11-20')).toBe(true);
    expect(nationalHolidays(2023).has('2023-11-20')).toBe(false);
    expect(nationalHolidays(2026).has('2026-04-03')).toBe(true);
    expect(nationalHolidays(2026).has('2026-02-16')).toBe(false); // Carnaval não é feriado nacional
  });

  it('rejeita data inválida, dias fora do limite e dobro sem fundamento', () => {
    expect(() => calculateDeadline({ procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-02-30', days: 5 })).toThrow();
    expect(() => calculateDeadline({ procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-03-02', days: 0 })).toThrow();
    expect(() => calculateDeadline({ procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-03-02', days: 5, doubled: true })).toThrow(/fundamento/);
  });

  it('é determinístico', () => {
    const i = { procedure: 'cpc' as const, eventType: 'disponibilizacao_dje' as const, eventDate: '2026-03-02', days: 15, court: 'TJSP', calendar: [tjsp(2026)] };
    expect(calculateDeadline(i)).toEqual(calculateDeadline(i));
  });
});

describe('motor de prazos — CPC (dias úteis)', () => {
  it('disponibilização no DJe: publicação no dia útil seguinte e início no próximo', () => {
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'disponibilizacao_dje', eventDate: '2026-03-02', days: 15, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.publicationDate).toBe('2026-03-03');
    expect(r.startDate).toBe('2026-03-04');
    expect(r.finalDate).toBe('2026-03-24');
    expect(r.status).toBe('definitivo');
    expect(r.unit).toBe('uteis');
    expect(r.basis.join(' ')).toMatch(/11\.419/);
  });

  it('pula Sexta-feira Santa e fim de semana', () => {
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-04-01', days: 5, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.startDate).toBe('2026-04-02');
    expect(r.finalDate).toBe('2026-04-09');
    expect(r.skipped.map((s) => s.date)).toContain('2026-04-03');
  });

  it('início adiado por feriado nacional (20/11)', () => {
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-11-19', days: 1, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.finalDate).toBe('2026-11-23');
  });

  it('suspende no recesso de 20/12 a 20/01 (art. 220)', () => {
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-12-17', days: 15, court: 'TJSP', calendar: [tjsp(2026), tjsp(2027)] });
    expect(r.startDate).toBe('2026-12-18');
    expect(r.finalDate).toBe('2027-02-09');
    expect(r.status).toBe('definitivo');
  });

  it('aplica feriado aprovado do tribunal (Carnaval) e ignora o de outro tribunal', () => {
    const carnaval: CalendarDay = { scope: 'tribunal', court: 'TJSP', startDate: '2027-02-08', endDate: '2027-02-09', kind: 'feriado', description: 'Carnaval', source: 'Provimento' };
    const outro: CalendarDay = { ...carnaval, court: 'TJRJ', startDate: '2027-02-10', endDate: '2027-02-10' };
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-12-17', days: 15, court: 'tjsp', calendar: [tjsp(2026), tjsp(2027), carnaval, outro] });
    expect(r.finalDate).toBe('2027-02-11');
  });

  it('feriado de comarca só vale para a comarca informada (sem diferenciar acentos/caixa)', () => {
    const local: CalendarDay = { scope: 'comarca', court: 'TJSP', locality: 'São Paulo', startDate: '2026-03-10', endDate: '2026-03-10', kind: 'feriado', description: 'Feriado municipal fictício de teste', source: 'teste' };
    const base = { procedure: 'cpc' as const, eventType: 'intimacao' as const, eventDate: '2026-03-06', days: 3, court: 'TJSP', calendar: [tjsp(2026), local] };
    expect(calculateDeadline({ ...base, locality: 'SAO PAULO' }).finalDate).toBe('2026-03-12');
    expect(calculateDeadline({ ...base, locality: 'Campinas' }).finalDate).toBe('2026-03-11');
  });

  it('suspensão de prazos aprovada (ex.: indisponibilidade do sistema) prorroga', () => {
    const susp: CalendarDay = { scope: 'tribunal', court: 'TJSP', startDate: '2026-03-24', endDate: '2026-03-24', kind: 'expediente_encerrado', description: 'Indisponibilidade do sistema', source: 'Comunicado' };
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'disponibilizacao_dje', eventDate: '2026-03-02', days: 15, court: 'TJSP', calendar: [tjsp(2026), susp] });
    expect(r.finalDate).toBe('2026-03-25');
  });

  it('prazo em dobro com fundamento', () => {
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-03-02', days: 15, doubled: true, doubledReason: 'CPC art. 183 (Fazenda Pública)', court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.totalDays).toBe(30);
    expect(r.basis.join(' ')).toMatch(/art\. 183/);
  });

  it('provisório sem tribunal ou sem calendário aprovado do ano', () => {
    expect(calculateDeadline({ procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-03-02', days: 5 }).status).toBe('provisorio');
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-12-17', days: 15, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.status).toBe('provisorio');
    expect(r.warnings.join(' ')).toMatch(/2027/);
  });

  it('termo inicial manual em dia não útil gera alerta', () => {
    const r = calculateDeadline({ procedure: 'cpc', eventType: 'data_inicio', eventDate: '2026-03-07', days: 1, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.warnings.join(' ')).toMatch(/não é dia útil/);
  });
});

describe('motor de prazos — outros ritos', () => {
  it('CLT 8 dias úteis', () => {
    const r = calculateDeadline({ procedure: 'clt', eventType: 'intimacao', eventDate: '2026-03-02', days: 8, court: 'TRT2', calendar: [{ ...tjsp(2026), court: 'TRT2' }] });
    expect(r.finalDate).toBe('2026-03-12');
    expect(r.basis.join(' ')).toMatch(/775/);
  });

  it('CPP: intimação na sexta começa na segunda (Súmula 310/STF)', () => {
    const r = calculateDeadline({ procedure: 'cpp', eventType: 'intimacao', eventDate: '2026-06-05', days: 5, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.startDate).toBe('2026-06-08');
    expect(r.finalDate).toBe('2026-06-12');
    expect(r.unit).toBe('corridos');
  });

  it('CPP: vencimento no sábado prorroga para segunda', () => {
    const r = calculateDeadline({ procedure: 'cpp', eventType: 'intimacao', eventDate: '2026-06-08', days: 5, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.finalDate).toBe('2026-06-15');
  });

  it('CPP: recesso suspende (art. 798-A), salvo réu preso/urgência', () => {
    const base = { procedure: 'cpp' as const, eventType: 'intimacao' as const, eventDate: '2026-12-16', days: 5, court: 'TJSP', calendar: [tjsp(2026), tjsp(2027)] };
    expect(calculateDeadline(base).finalDate).toBe('2027-01-22');
    expect(calculateDeadline({ ...base, criminalUrgent: true }).finalDate).toBe('2026-12-21');
  });

  it('dias corridos genéricos não sofrem recesso', () => {
    const r = calculateDeadline({ procedure: 'corridos', eventType: 'intimacao', eventDate: '2026-12-16', days: 5, court: 'TJSP', calendar: [tjsp(2026)] });
    expect(r.finalDate).toBe('2026-12-21');
  });
});

describe('auxiliares', () => {
  it('dias úteis até o vencimento e prazo interno', () => {
    expect(businessDaysUntil('2026-03-06', '2026-03-10')).toBe(2);
    expect(businessDaysUntil('2026-03-10', '2026-03-06')).toBe(-2);
    expect(businessDaysUntil('2026-03-06', '2026-03-06')).toBe(0);
    expect(internalDate('2026-04-09', 3)).toBe('2026-04-06');
  });
});

describe('cobertura do calendário', () => {
  it('um feriado isolado do tribunal não torna o ano "conferido"', () => {
    const one: CalendarDay = { scope: 'tribunal', court: 'TJSP', startDate: '2026-03-10', endDate: '2026-03-10', kind: 'feriado', description: 'x', source: 'y' };
    expect(calculateDeadline({ procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-03-02', days: 5, court: 'TJSP', calendar: [one] }).status).toBe('provisorio');
  });
});
