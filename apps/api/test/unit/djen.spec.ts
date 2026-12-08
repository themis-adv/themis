import { djenItem } from '../fixtures/djen';
import { contentHash, DjenClient, normalizeDjenItem, parseDate } from '../../src/integrations/djen';

const CNJ = '12345671320248260100';
const res = (status: number, body: string, headers: Record<string, string> = {}) => Promise.resolve(new Response(body, { status, headers }));

describe('DJEN — normalização defensiva', () => {
  it('normaliza campos snake_case e camelCase', () => {
    const n = normalizeDjenItem(djenItem());
    expect(n).toMatchObject({ externalId: '987654', availableAt: '2026-03-02', court: 'TJSP', cnj: CNJ, kind: 'Intimação', organ: '1ª Vara Cível' });
    expect(n.lawyers).toEqual([{ name: 'ADV TESTE', oab: '123456', uf: 'SP' }]);
    const c = normalizeDjenItem({ id: 'abc', dataDisponibilizacao: '02/03/2026', texto: 'x'.repeat(20), numeroProcesso: CNJ });
    expect(c).toMatchObject({ availableAt: '2026-03-02', cnj: CNJ });
  });

  it('rejeita item sem texto/data/id e descarta link não-https', () => {
    expect(() => normalizeDjenItem({ id: 1, texto: 'abc' })).toThrow();
    expect(normalizeDjenItem(djenItem({ link: 'javascript:alert(1)' })).link).toBeNull();
  });

  it('número inválido não vira CNJ', () => {
    expect(normalizeDjenItem(djenItem({ numeroprocessocommascara: '1234567-00.2024.8.26.0100' })).cnj).toBeNull();
  });

  it('hash ignora caixa, acentos, espaços e HTML', () => {
    expect(contentHash('<p>Intimação  da   PARTE</p>', CNJ)).toBe(contentHash('intimacao da parte', CNJ));
    expect(contentHash('intimacao da parte', CNJ)).not.toBe(contentHash('intimacao da parte', '1'));
    expect(parseDate('2026-03-02T10:00:00')).toBe('2026-03-02');
  });
});

describe('DJEN — cliente HTTP', () => {
  const c = new DjenClient();
  const q = { oab: '123.456', uf: 'sp', from: '2026-03-01', to: '2026-03-05', page: 1, pageSize: 100 };

  it('monta a consulta e conta itens inválidos', async () => {
    let url = '';
    const f = ((u: URL) => { url = String(u); return res(200, JSON.stringify({ status: 'success', count: 2, items: [djenItem(), { id: 2 }] })); }) as unknown as typeof fetch;
    const r = await c.fetchPage(q, f);
    expect(url).toContain('numeroOab=123456');
    expect(url).toContain('ufOab=SP');
    expect(url).toContain('dataDisponibilizacaoInicio=2026-03-01');
    expect(r.items).toHaveLength(1);
    expect(r.invalid).toBe(1);
    expect(r.total).toBe(2);
  });

  it('identifica bloqueio geográfico, limite de taxa e resposta não-JSON', async () => {
    const geo = (() => res(403, '<HTML>The Amazon CloudFront distribution is configured to block access from your country.</HTML>')) as unknown as typeof fetch;
    await expect(c.fetchPage(q, geo)).rejects.toMatchObject({ kind: 'geo' });
    const rate = (() => res(429, '', { 'retry-after': '30' })) as unknown as typeof fetch;
    await expect(c.fetchPage(q, rate)).rejects.toMatchObject({ kind: 'rate', retryAfterSec: 30 });
    const html = (() => res(200, '<html></html>')) as unknown as typeof fetch;
    await expect(c.fetchPage(q, html)).rejects.toMatchObject({ kind: 'format' });
    const net = (() => Promise.reject(new Error('ECONNRESET'))) as unknown as typeof fetch;
    await expect(c.fetchPage(q, net)).rejects.toMatchObject({ kind: 'network' });
  });
});
