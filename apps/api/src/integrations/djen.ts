import { createHash } from 'node:crypto';
import { isValidCNJ, onlyDigits } from '../common/br-docs';

/**
 * Conector DJEN — Diário de Justiça Eletrônico Nacional (plataforma Comunica PJe, CNJ).
 * - Endpoint público: GET {DJEN_BASE_URL}/api/v1/comunicacao
 * - Filtros usados: numeroOab, ufOab, dataDisponibilizacaoInicio, dataDisponibilizacaoFim, pagina, itensPorPagina
 * - Sem autenticação. O serviço bloqueia acessos de fora do Brasil (CloudFront 403): o servidor do
 *   THEMIS precisa estar hospedado no Brasil para a captura funcionar.
 * - Cobertura: comunicações publicadas no DJEN. NÃO cobre o Domicílio Judicial Eletrônico, diários
 *   que ainda não migraram para o DJEN nem intimações feitas só no portal do tribunal.
 *
 * Os nomes dos campos da resposta não foram conferidos em chamada real a partir deste ambiente
 * (bloqueio geográfico). O normalizador aceita as variações conhecidas (snake_case e camelCase) e
 * guarda o item bruto em `raw` para conferência.
 */

export class DjenError extends Error {
  constructor(message: string, public kind: 'geo' | 'rate' | 'http' | 'network' | 'format', public retryAfterSec?: number) {
    super(message);
  }
}

export interface DjenQuery { oab: string; uf: string; from: string; to: string; page: number; pageSize: number }

export interface NormalizedPublication {
  externalId: string;
  availableAt: string; // AAAA-MM-DD
  court: string | null;
  organ: string | null;
  kind: string | null;
  docType: string | null;
  className: string | null;
  cnj: string | null;
  processNumberRaw: string | null;
  text: string;
  link: string | null;
  recipients: { name: string; pole: string | null }[];
  lawyers: { name: string; oab: string | null; uf: string | null }[];
  contentHash: string;
  raw: unknown;
}

type Obj = Record<string, unknown>;
const pick = (o: Obj, ...keys: string[]) => {
  for (const k of keys) {
    const v = o[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
};
const str = (v: unknown) => (v == null ? null : String(v).trim() || null);

/** Data "AAAA-MM-DD" a partir de ISO, "AAAA-MM-DD hh:mm" ou "DD/MM/AAAA". */
export function parseDate(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

/** Remove marcação HTML para busca e hash; o texto exibido continua sendo o original. */
export const plain = (html: string) => html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

/** Hash de conteúdo para detectar duplicidade (09.08): texto normalizado + número do processo. */
export function contentHash(text: string, processNumber: string | null) {
  const t = plain(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(`${onlyDigits(processNumber ?? '')}|${t}`).digest('hex');
}

export function normalizeDjenItem(item: unknown): NormalizedPublication {
  if (!item || typeof item !== 'object') throw new DjenError('Item de comunicação inválido', 'format');
  const o = item as Obj;
  const text = str(pick(o, 'texto', 'text', 'conteudo'));
  const availableAt = parseDate(pick(o, 'data_disponibilizacao', 'datadisponibilizacao', 'dataDisponibilizacao'));
  const id = str(pick(o, 'id', 'hash', 'idComunicacao'));
  if (!text || !availableAt || !id) throw new DjenError('Comunicação sem texto, data de disponibilização ou identificador', 'format');
  const rawNumber = str(pick(o, 'numeroprocessocommascara', 'numero_processo', 'numeroProcesso', 'numeroprocesso'));
  const digits = onlyDigits(rawNumber ?? '');
  const cnj = digits.length === 20 && isValidCNJ(digits) ? digits : null;
  const dests = Array.isArray(o.destinatarios) ? (o.destinatarios as Obj[]) : [];
  const advs = Array.isArray(o.destinatarioadvogados) ? (o.destinatarioadvogados as Obj[]) : Array.isArray(o.destinatarioAdvogados) ? (o.destinatarioAdvogados as Obj[]) : [];
  return {
    externalId: id,
    availableAt,
    court: str(pick(o, 'siglaTribunal', 'sigla_tribunal', 'tribunal'))?.toUpperCase() ?? null,
    organ: str(pick(o, 'nomeOrgao', 'nome_orgao', 'orgao')),
    kind: str(pick(o, 'tipoComunicacao', 'tipo_comunicacao')),
    docType: str(pick(o, 'tipoDocumento', 'tipo_documento')),
    className: str(pick(o, 'nomeClasse', 'nome_classe', 'classe')),
    cnj,
    processNumberRaw: rawNumber,
    text,
    link: (() => { const l = str(pick(o, 'link', 'url')); return l && /^https:\/\//i.test(l) ? l : null; })(),
    recipients: dests.map((d) => ({ name: str(d?.nome) ?? '', pole: str(d?.polo) })).filter((d) => d.name),
    lawyers: advs.map((x) => {
      const a = (x?.advogado && typeof x.advogado === 'object' ? x.advogado : x) as Obj;
      return { name: str(a.nome) ?? '', oab: str(pick(a, 'numero_oab', 'numeroOab')), uf: str(pick(a, 'uf_oab', 'ufOab')) };
    }).filter((x) => x.name),
    contentHash: contentHash(text, rawNumber),
    raw: item,
  };
}

export class DjenClient {
  readonly base = (process.env.DJEN_BASE_URL ?? 'https://comunicaapi.pje.jus.br').replace(/\/$/, '');
  readonly enabled = process.env.DJEN_ENABLED !== '0';

  async fetchPage(q: DjenQuery, fetchImpl: typeof fetch = fetch): Promise<{ items: NormalizedPublication[]; total: number | null; invalid: number }> {
    const url = new URL(`${this.base}/api/v1/comunicacao`);
    url.searchParams.set('numeroOab', onlyDigits(q.oab));
    url.searchParams.set('ufOab', q.uf.toUpperCase());
    url.searchParams.set('dataDisponibilizacaoInicio', q.from);
    url.searchParams.set('dataDisponibilizacaoFim', q.to);
    url.searchParams.set('pagina', String(q.page));
    url.searchParams.set('itensPorPagina', String(q.pageSize));
    let res: Response;
    try {
      res = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'THEMIS/1.0' }, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new DjenError(`Falha de rede ao consultar o DJEN: ${(e as Error).message}`, 'network');
    }
    if (res.status === 429) throw new DjenError('DJEN limitou a taxa de consultas (429)', 'rate', Number(res.headers.get('retry-after')) || 60);
    const body = await res.text();
    if (res.status === 403 && /cloudfront/i.test(body) && /country/i.test(body)) {
      throw new DjenError('O DJEN bloqueia acessos de fora do Brasil. Hospede o servidor do THEMIS no Brasil para capturar publicações.', 'geo');
    }
    if (!res.ok) throw new DjenError(`DJEN respondeu HTTP ${res.status}`, 'http');
    let json: Obj;
    try {
      json = JSON.parse(body);
    } catch {
      throw new DjenError('Resposta do DJEN não é JSON', 'format');
    }
    const list = (Array.isArray(json.items) ? json.items : Array.isArray(json.content) ? json.content : Array.isArray(json) ? json : null) as unknown[] | null;
    if (!list) throw new DjenError('Resposta do DJEN sem lista de comunicações', 'format');
    const items: NormalizedPublication[] = [];
    let invalid = 0;
    for (const it of list) {
      try { items.push(normalizeDjenItem(it)); } catch { invalid++; }
    }
    const total = typeof json.count === 'number' ? json.count : typeof json.totalElements === 'number' ? json.totalElements : null;
    return { items, total, invalid };
  }
}
