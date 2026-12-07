import { createHash } from 'node:crypto';
import { onlyDigits, parseCNJ } from '../common/br-docs';

/**
 * Conector DataJud (API Pública do CNJ).
 * - Endpoint: POST {DATAJUD_BASE_URL}/api_publica_{alias}/_search
 * - Autenticação: cabeçalho "Authorization: APIKey {DATAJUD_API_KEY}" (chave pública divulgada pelo CNJ)
 * - Escopo: metadados e movimentos de processos públicos. A API pública NÃO retorna partes,
 *   não retorna processos em segredo de justiça e NÃO permite busca por OAB.
 */

const UFS = ['ac', 'al', 'ap', 'am', 'ba', 'ce', 'df', 'es', 'go', 'ma', 'mt', 'ms', 'mg', 'pa', 'pb', 'pr', 'pe', 'pi', 'rj', 'rn', 'rs', 'ro', 'rr', 'sc', 'se', 'sp', 'to'];
const STATE_COURT: Record<string, string> = { df: 'tjdft' };

/** Alias do índice DataJud a partir do segmento (J) e tribunal (TR) do número CNJ. */
export function datajudAlias(cnj: string): { alias: string; tribunal: string } | null {
  const { segment, tr } = parseCNJ(cnj);
  const n = Number(tr);
  switch (segment) {
    case '3': return tr === '00' ? { alias: 'stj', tribunal: 'STJ' } : null;
    case '4': return n >= 1 && n <= 6 ? { alias: `trf${n}`, tribunal: `TRF${n}` } : null;
    case '5': return n === 0 ? { alias: 'tst', tribunal: 'TST' } : n >= 1 && n <= 24 ? { alias: `trt${n}`, tribunal: `TRT${n}` } : null;
    case '6': return n >= 1 && n <= 27 ? { alias: `tre-${UFS[n - 1]}`, tribunal: `TRE-${UFS[n - 1].toUpperCase()}` } : null;
    case '7': return n === 0 ? { alias: 'stm', tribunal: 'STM' } : null;
    case '8': {
      if (n < 1 || n > 27) return null;
      const uf = UFS[n - 1];
      const alias = STATE_COURT[uf] ?? `tj${uf}`;
      return { alias, tribunal: alias.toUpperCase() };
    }
    case '9': {
      const m: Record<number, string> = { 13: 'tjmmg', 21: 'tjmrs', 26: 'tjmsp' };
      return m[n] ? { alias: m[n], tribunal: m[n].toUpperCase() } : null;
    }
    default: return null; // 1 = STF e 2 = CNJ não estão na API pública
  }
}

/** Catálogo de cobertura (08.01): gerado da mesma tabela usada pelo conector. */
export function datajudCatalog() {
  const rows: { tribunal: string; alias: string; segmento: string }[] = [];
  rows.push({ tribunal: 'STJ', alias: 'stj', segmento: 'Superior' }, { tribunal: 'TST', alias: 'tst', segmento: 'Superior' }, { tribunal: 'STM', alias: 'stm', segmento: 'Superior' });
  for (let i = 1; i <= 6; i++) rows.push({ tribunal: `TRF${i}`, alias: `trf${i}`, segmento: 'Federal' });
  UFS.forEach((uf) => rows.push({ tribunal: (STATE_COURT[uf] ?? `tj${uf}`).toUpperCase(), alias: STATE_COURT[uf] ?? `tj${uf}`, segmento: 'Estadual' }));
  for (let i = 1; i <= 24; i++) rows.push({ tribunal: `TRT${i}`, alias: `trt${i}`, segmento: 'Trabalho' });
  UFS.forEach((uf) => rows.push({ tribunal: `TRE-${uf.toUpperCase()}`, alias: `tre-${uf}`, segmento: 'Eleitoral' }));
  rows.push({ tribunal: 'TJMMG', alias: 'tjmmg', segmento: 'Militar estadual' }, { tribunal: 'TJMRS', alias: 'tjmrs', segmento: 'Militar estadual' }, { tribunal: 'TJMSP', alias: 'tjmsp', segmento: 'Militar estadual' });
  return rows;
}

export interface NormalizedMovement {
  occurredAt: Date;
  code: number | null;
  description: string;
  sourceId: string | null;
  dedupHash: string;
  raw: unknown;
}

export interface NormalizedProcess {
  cnj: string;
  court: string;
  organ: string | null;
  className: string | null;
  subject: string | null;
  grade: string | null;
  filedAt: string | null;
  system: string | null;
  sourceUpdatedAt: string | null;
  secrecyLevel: number | null;
  movements: NormalizedMovement[];
}

export class DatajudError extends Error {
  constructor(message: string, public readonly kind: 'not_configured' | 'unsupported' | 'not_found' | 'auth' | 'rate_limit' | 'upstream' | 'network') {
    super(message);
  }
}

/** Hash de deduplicação (08.05): código + data/hora + descrição + complementos. Payload bruto é guardado. */
export function movementHash(m: { codigo?: number; dataHora?: string; nome?: string; complementosTabelados?: unknown }) {
  return createHash('sha256').update(JSON.stringify([m.codigo ?? null, m.dataHora ?? null, (m.nome ?? '').trim(), m.complementosTabelados ?? null])).digest('hex');
}

export function normalize(source: any, tribunal: string): NormalizedProcess {
  const movs: any[] = Array.isArray(source?.movimentos) ? source.movimentos : [];
  return {
    cnj: onlyDigits(String(source?.numeroProcesso ?? '')),
    court: source?.tribunal ?? tribunal,
    organ: source?.orgaoJulgador?.nome ?? null,
    className: source?.classe?.nome ?? null,
    subject: Array.isArray(source?.assuntos) ? source.assuntos.map((x: any) => (Array.isArray(x) ? x.map((y: any) => y?.nome).join(' / ') : x?.nome)).filter(Boolean).join('; ') || null : null,
    grade: source?.grau ?? null,
    filedAt: source?.dataAjuizamento ?? null,
    system: source?.sistema?.nome ?? null,
    sourceUpdatedAt: source?.dataHoraUltimaAtualizacao ?? null,
    secrecyLevel: typeof source?.nivelSigilo === 'number' ? source.nivelSigilo : null,
    movements: movs
      .filter((m) => m?.dataHora && m?.nome)
      .map((m) => {
        const compl = Array.isArray(m.complementosTabelados) && m.complementosTabelados.length
          ? ` (${m.complementosTabelados.map((c: any) => [c?.nome, c?.descricao].filter(Boolean).join(': ')).join('; ')})`
          : '';
        return {
          occurredAt: new Date(m.dataHora),
          code: typeof m.codigo === 'number' ? m.codigo : null,
          description: `${String(m.nome).trim()}${compl}`,
          sourceId: null,
          dedupHash: movementHash(m),
          raw: m,
        };
      })
      .sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime()),
  };
}

export type FetchFn = typeof fetch;

export class DatajudClient {
  constructor(private fetchFn: FetchFn = fetch, private env = process.env) {}

  get configured() {
    return !!this.env.DATAJUD_API_KEY;
  }

  async fetchByCnj(cnjRaw: string): Promise<{ process: NormalizedProcess; alias: string; raw: unknown; fetchedAt: Date }> {
    const cnj = onlyDigits(cnjRaw);
    if (!this.configured) throw new DatajudError('Conector DataJud não configurado (DATAJUD_API_KEY ausente).', 'not_configured');
    const target = datajudAlias(cnj);
    if (!target) throw new DatajudError('Tribunal deste número não está disponível na API pública do DataJud.', 'unsupported');
    const base = this.env.DATAJUD_BASE_URL ?? 'https://api-publica.datajud.cnj.jus.br';
    let res: Response;
    try {
      res = await this.fetchFn(`${base}/api_publica_${target.alias}/_search`, {
        method: 'POST',
        headers: { Authorization: `APIKey ${this.env.DATAJUD_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: { match: { numeroProcesso: cnj } }, size: 10 }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new DatajudError(`Falha de rede ao consultar o DataJud: ${(e as Error).message}`, 'network');
    }
    if (res.status === 401 || res.status === 403) throw new DatajudError('DataJud recusou a chave de API. Verifique se a chave pública vigente foi configurada.', 'auth');
    if (res.status === 429) throw new DatajudError('Limite de consultas do DataJud atingido. Tente novamente mais tarde.', 'rate_limit');
    if (!res.ok) throw new DatajudError(`DataJud respondeu ${res.status}.`, 'upstream');
    const body: any = await res.json();
    const hits: any[] = body?.hits?.hits ?? [];
    if (!hits.length) throw new DatajudError('Processo não encontrado no DataJud. Processos em segredo de justiça ou ainda não enviados pelo tribunal não aparecem na API pública.', 'not_found');
    // O mesmo número pode ter registros por grau; une os movimentos sem duplicar.
    const parts = hits.map((h) => normalize(h._source, target.tribunal));
    const main = parts.sort((x, y) => (y.sourceUpdatedAt ?? '').localeCompare(x.sourceUpdatedAt ?? ''))[0];
    const seen = new Set<string>();
    const movements = parts.flatMap((p) => p.movements).filter((m) => (seen.has(m.dedupHash) ? false : (seen.add(m.dedupHash), true)))
      .sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime());
    return { process: { ...main, cnj, movements }, alias: target.alias, raw: hits.map((h) => h._source), fetchedAt: new Date() };
  }
}
