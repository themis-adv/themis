import { occurrences } from '../../src/tasks/recurrence';
import { zonedToUtc } from '../../src/common/urgency';

describe('recorrência de tarefas', () => {
  it('mensal no dia 31 usa o último dia de meses curtos e adia para dia útil', () => {
    const o = occurrences({ freq: 'mensal', interval: 1, monthDay: 31, startDate: '2026-01-01', businessDaysOnly: true }, '2026-05-31');
    expect(o.map((x) => x.cycleKey)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    // 31/01/2026 é sábado → 02/02; 28/02 sábado → 02/03; 31/05 domingo → 01/06
    expect(o.map((x) => x.date)).toEqual(['2026-02-02', '2026-03-02', '2026-03-31', '2026-04-30', '2026-06-01']);
  });

  it('semanal respeita dia da semana, intervalo e limite de ocorrências', () => {
    const o = occurrences({ freq: 'semanal', interval: 2, weekday: 1, startDate: '2026-03-04', maxCount: 3, businessDaysOnly: false }, '2026-12-31');
    expect(o.map((x) => x.date)).toEqual(['2026-03-09', '2026-03-23', '2026-04-06']);
  });

  it('diária útil pula fins de semana e feriados nacionais (Sexta-feira Santa)', () => {
    const o = occurrences({ freq: 'diaria', interval: 1, startDate: '2026-04-01', businessDaysOnly: true }, '2026-04-07');
    expect(o.map((x) => x.date)).toEqual(['2026-04-01', '2026-04-02', '2026-04-06', '2026-04-07']);
  });

  it('respeita data final e é estável (mesmos ciclos a cada geração)', () => {
    const r = { freq: 'semanal' as const, interval: 1, weekday: 5, startDate: '2026-03-01', endDate: '2026-03-20', businessDaysOnly: true };
    expect(occurrences(r, '2026-12-31')).toEqual(occurrences(r, '2026-12-31'));
    expect(occurrences(r, '2026-12-31')).toHaveLength(3);
  });

  it('converte hora local de São Paulo para UTC', () => {
    expect(zonedToUtc('2026-03-02', '18:00', 'America/Sao_Paulo').toISOString()).toBe('2026-03-02T21:00:00.000Z');
    expect(zonedToUtc('2026-07-01', '09:30', 'Europe/Lisbon').toISOString()).toBe('2026-07-01T08:30:00.000Z');
  });
});
