import { cnjCheckDigits } from '../../src/common/br-docs';
import { DatajudClient, DatajudError, datajudAlias, datajudCatalog, movementHash, normalize } from '../../src/integrations/datajud';

const cnj = (j: string, tr: string) => {
  const dd = cnjCheckDigits('0012345', '2023', j, tr, '0001');
  return `0012345${dd}2023${j}${tr}0001`;
};

// Payload no formato documentado da API pública do DataJud (fixture; não é resposta real capturada)
const fixture = {
  hits: { hits: [{ _source: {
    numeroProcesso: cnj('8', '26'), tribunal: 'TJSP', grau: 'G1', dataAjuizamento: '2023-03-01T00:00:00.000Z',
    dataHoraUltimaAtualizacao: '2024-05-10T12:00:00.000Z', nivelSigilo: 0,
    classe: { codigo: 7, nome: 'Procedimento Comum Cível' }, sistema: { codigo: 1, nome: 'SAJ' },
    orgaoJulgador: { codigo: 1, nome: '1ª Vara Cível' }, assuntos: [{ codigo: 1, nome: 'Indenização por Dano Moral' }],
    movimentos: [
      { codigo: 26, nome: 'Distribuição', dataHora: '2023-03-01T10:00:00.000Z' },
      { codigo: 123, nome: 'Conclusão', dataHora: '2023-03-02T10:00:00.000Z', complementosTabelados: [{ nome: 'tipo de conclusão', descricao: 'para despacho' }] },
      { codigo: 26, nome: 'Distribuição', dataHora: '2023-03-01T10:00:00.000Z' },
    ],
  } }] },
};

describe('Conector DataJud', () => {
  it('mapeia segmento/tribunal do CNJ para o índice', () => {
    expect(datajudAlias(cnj('8', '26'))).toEqual({ alias: 'tjsp', tribunal: 'TJSP' });
    expect(datajudAlias(cnj('8', '07'))?.alias).toBe('tjdft');
    expect(datajudAlias(cnj('4', '03'))?.alias).toBe('trf3');
    expect(datajudAlias(cnj('5', '02'))?.alias).toBe('trt2');
    expect(datajudAlias(cnj('5', '00'))?.alias).toBe('tst');
    expect(datajudAlias(cnj('6', '26'))?.alias).toBe('tre-sp');
    expect(datajudAlias(cnj('1', '00'))).toBeNull(); // STF fora da API pública
    expect(datajudCatalog().length).toBeGreaterThan(80);
  });

  it('normaliza e deduplica movimentos', () => {
    const n = normalize(fixture.hits.hits[0]._source, 'TJSP');
    expect(n.className).toBe('Procedimento Comum Cível');
    expect(n.organ).toBe('1ª Vara Cível');
    expect(n.movements).toHaveLength(3);
    expect(new Set(n.movements.map((m) => m.dedupHash)).size).toBe(2);
    expect(n.movements[2].description).toContain('para despacho');
    expect(movementHash({ codigo: 1, dataHora: 'x', nome: 'A' })).not.toBe(movementHash({ codigo: 1, dataHora: 'x', nome: 'A', complementosTabelados: [1] }));
  });

  it('envia a requisição no formato documentado e une resultados', async () => {
    const calls: any[] = [];
    const f = (async (url: string, init: any) => { calls.push({ url, init }); return new Response(JSON.stringify(fixture), { status: 200 }); }) as any;
    const c = new DatajudClient(f, { DATAJUD_API_KEY: 'chave', DATAJUD_BASE_URL: 'https://exemplo' } as any);
    const r = await c.fetchByCnj(cnj('8', '26'));
    expect(calls[0].url).toBe('https://exemplo/api_publica_tjsp/_search');
    expect(calls[0].init.headers.Authorization).toBe('APIKey chave');
    expect(JSON.parse(calls[0].init.body).query.match.numeroProcesso).toBe(cnj('8', '26'));
    expect(r.process.movements).toHaveLength(2);
  });

  it('erros são explícitos, nunca simulados', async () => {
    await expect(new DatajudClient(fetch, {} as any).fetchByCnj(cnj('8', '26'))).rejects.toMatchObject({ kind: 'not_configured' });
    const mk = (status: number, body: unknown = {}) => new DatajudClient((async () => new Response(JSON.stringify(body), { status })) as any, { DATAJUD_API_KEY: 'k' } as any);
    await expect(mk(401).fetchByCnj(cnj('8', '26'))).rejects.toMatchObject({ kind: 'auth' });
    await expect(mk(429).fetchByCnj(cnj('8', '26'))).rejects.toMatchObject({ kind: 'rate_limit' });
    await expect(mk(200, { hits: { hits: [] } }).fetchByCnj(cnj('8', '26'))).rejects.toMatchObject({ kind: 'not_found' });
    await expect(mk(200).fetchByCnj(cnj('1', '00'))).rejects.toBeInstanceOf(DatajudError);
  });
});
