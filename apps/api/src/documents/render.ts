import { AlignmentType, Document as DocxDocument, Footer, Header, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { Parser } from 'htmlparser2';
import PDFDocument from 'pdfkit';

/**
 * Modelos e minutas (13.04 / 13.05 / 14.01).
 * - O corpo é HTML restrito (parágrafos, títulos, listas, negrito/itálico/sublinhado, alinhamento).
 * - Variáveis: {grupo.campo}. Valores são escapados antes de entrar no HTML (nunca interpretados).
 * - Toda variável usada precisa ter valor antes da geração; faltantes são listadas para preenchimento.
 */

export const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ALLOWED = new Set(['p', 'h1', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'br', 'blockquote']);
const ALIGNABLE = new Set(['p', 'h1', 'h2', 'h3', 'li']);
const DROP_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'textarea', 'select', 'title', 'head']);
const VOID = new Set(['br']);

/**
 * Limpa HTML (editor, conversão de DOCX, modelos) para o subconjunto permitido, por lista de
 * permissões: tags fora da lista somem (o texto de dentro fica, exceto em script/style etc.),
 * nenhum atributo passa além de text-align, e todo texto é reescapado.
 */
export function sanitizeDoc(html: string) {
  let out = '';
  let drop = 0;
  const stack: string[] = [];
  const p = new Parser({
    onopentag(name, attrs) {
      if (DROP_CONTENT.has(name)) { drop++; return; }
      if (drop || !ALLOWED.has(name)) return;
      const m = ALIGNABLE.has(name) ? /text-align\s*:\s*(left|right|center|justify)/i.exec(attrs.style ?? '') : null;
      out += m ? `<${name} style="text-align:${m[1].toLowerCase()}">` : `<${name}>`;
      if (!VOID.has(name)) stack.push(name);
    },
    ontext(t) { if (!drop) out += escapeHtml(t); },
    onclosetag(name) {
      if (DROP_CONTENT.has(name)) { drop = Math.max(0, drop - 1); return; }
      if (drop || !ALLOWED.has(name) || VOID.has(name)) return;
      const i = stack.lastIndexOf(name);
      if (i < 0) return;
      while (stack.length > i) out += `</${stack.pop()}>`;
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true, recognizeSelfClosing: true });
  p.write(html);
  p.end();
  while (stack.length) out += `</${stack.pop()}>`;
  return out.replace(/<p><\/p>/g, '').trim();
}

const VAR_RE = /\{([a-z_]+(?:\.[a-z_]+)+)\}/g;

export function variablesIn(body: string) {
  return [...new Set([...body.matchAll(VAR_RE)].map((m) => m[1]))];
}


export type VarContext = Record<string, string | null | undefined>;

/** Renderiza; devolve faltantes em vez de gerar documento incompleto. */
export function renderTemplate(body: string, ctx: VarContext) {
  const missing = variablesIn(body).filter((v) => !String(ctx[v] ?? '').trim());
  if (missing.length) return { ok: false as const, missing };
  const html = body.replace(VAR_RE, (_, k: string) => escapeHtml(String(ctx[k])).replace(/\n/g, '<br>'));
  return { ok: true as const, html: sanitizeDoc(html) };
}

/** Catálogo de variáveis oferecido no editor. */
export const VARIABLES: { key: string; label: string }[] = [
  { key: 'cliente.nome', label: 'Nome do cliente' },
  { key: 'cliente.documento', label: 'CPF/CNPJ do cliente' },
  { key: 'cliente.tipo', label: 'Pessoa física/jurídica' },
  { key: 'cliente.email', label: 'E-mail do cliente' },
  { key: 'cliente.telefone', label: 'Telefone do cliente' },
  { key: 'cliente.endereco', label: 'Endereço do cliente' },
  { key: 'cliente.representante', label: 'Representante legal (PJ)' },
  { key: 'processo.numero', label: 'Número do processo (CNJ)' },
  { key: 'processo.tribunal', label: 'Tribunal' },
  { key: 'processo.orgao', label: 'Órgão julgador' },
  { key: 'processo.classe', label: 'Classe processual' },
  { key: 'processo.assunto', label: 'Assunto' },
  { key: 'caso.titulo', label: 'Título do caso' },
  { key: 'caso.numero', label: 'Número interno do caso' },
  { key: 'caso.area', label: 'Área do caso' },
  { key: 'advogado.nome', label: 'Nome do advogado (usuário)' },
  { key: 'advogado.oab', label: 'OAB do advogado' },
  { key: 'advogado.email', label: 'E-mail do advogado' },
  { key: 'escritorio.nome', label: 'Nome do escritório' },
  { key: 'escritorio.razao_social', label: 'Razão social' },
  { key: 'escritorio.cnpj', label: 'CNPJ do escritório' },
  { key: 'escritorio.oab', label: 'Registro da sociedade na OAB' },
  { key: 'escritorio.endereco', label: 'Endereço do escritório' },
  { key: 'data.hoje', label: 'Data de hoje por extenso' },
  { key: 'data.hoje_curta', label: 'Data de hoje (dd/mm/aaaa)' },
  { key: 'contrato.numero', label: 'Número do contrato' },
  { key: 'contrato.objeto', label: 'Objeto/escopo do contrato' },
  { key: 'contrato.vigencia_inicio', label: 'Início da vigência' },
  { key: 'contrato.vigencia_fim', label: 'Fim da vigência' },
  { key: 'contrato.original_numero', label: 'Número do contrato original (aditivo/distrato)' },
  { key: 'honorarios.modalidade', label: 'Modalidade de honorários' },
  { key: 'honorarios.valor', label: 'Valor total dos honorários' },
  { key: 'honorarios.parcelas', label: 'Número de parcelas' },
  { key: 'honorarios.valor_parcela', label: 'Valor de cada parcela' },
  { key: 'honorarios.primeiro_vencimento', label: 'Primeiro vencimento' },
  { key: 'honorarios.percentual_exito', label: 'Percentual de êxito' },
  { key: 'honorarios.gatilho_exito', label: 'Evento que gera o êxito' },
  { key: 'honorarios.valor_hora', label: 'Valor da hora' },
];

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const dateLong = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
};
export const dateShort = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
export const money = (v: string | number) =>
  Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export function fmtAddress(a: unknown) {
  if (!a || typeof a !== 'object') return '';
  const x = a as Record<string, string>;
  const street = [x.logradouro, x.numero].filter(Boolean).join(', ');
  const parts = [street, x.complemento, x.bairro, [x.cidade, x.uf].filter(Boolean).join('/'), x.cep ? `CEP ${x.cep}` : ''];
  return parts.filter((p) => p && p.trim()).join(' — ');
}
export function fmtCpfCnpj(d?: string | null) {
  if (!d) return '';
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
}

// ---------------------------------------------------------------------
// HTML restrito → blocos (base para PDF e DOCX, preservando a formatação)
// ---------------------------------------------------------------------

export interface Run { text: string; bold?: boolean; italic?: boolean; underline?: boolean }
export interface Block { type: 'p' | 'h1' | 'h2' | 'h3' | 'li' | 'quote'; align?: 'left' | 'right' | 'center' | 'justify'; prefix?: string; runs: Run[] }

export function toBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let cur: Block | null = null;
  const marks = { bold: 0, italic: 0, underline: 0 };
  const lists: { ordered: boolean; n: number }[] = [];
  let quote = 0;
  const open = (type: Block['type'], style?: string) => {
    const m = style?.match(/text-align:\s*(left|right|center|justify)/);
    cur = { type, align: (m?.[1] as Block['align']) ?? undefined, runs: [] };
    if (type === 'li') {
      const l = lists[lists.length - 1];
      if (l) { l.n++; cur.prefix = l.ordered ? `${l.n}. ` : '• '; }
    }
    blocks.push(cur);
  };
  const p = new Parser({
    onopentag(name, attrs) {
      if (['p', 'h1', 'h2', 'h3', 'li'].includes(name)) open(name as Block['type'], attrs.style);
      else if (name === 'blockquote') quote++;
      else if (name === 'ul' || name === 'ol') lists.push({ ordered: name === 'ol', n: 0 });
      else if (name === 'strong' || name === 'b') marks.bold++;
      else if (name === 'em' || name === 'i') marks.italic++;
      else if (name === 'u') marks.underline++;
      else if (name === 'br') { if (!cur) open(quote ? 'quote' : 'p'); cur!.runs.push({ text: '\n' }); }
    },
    ontext(t) {
      const text = t.replace(/\s+/g, ' ');
      if (!text.trim() && !cur) return;
      if (!cur) open(quote ? 'quote' : 'p');
      const r = { text, bold: marks.bold > 0, italic: marks.italic > 0, underline: marks.underline > 0 };
      const last = cur!.runs[cur!.runs.length - 1];
      if (last && last.text !== '\n' && last.bold === r.bold && last.italic === r.italic && last.underline === r.underline) last.text += text;
      else cur!.runs.push(r);
    },
    onclosetag(name) {
      if (['p', 'h1', 'h2', 'h3', 'li'].includes(name)) cur = null;
      else if (name === 'blockquote') { quote--; cur = null; }
      else if (name === 'ul' || name === 'ol') lists.pop();
      else if (name === 'strong' || name === 'b') marks.bold--;
      else if (name === 'em' || name === 'i') marks.italic--;
      else if (name === 'u') marks.underline--;
    },
  }, { decodeEntities: true });
  p.write(html);
  p.end();
  if (quote) for (const b of blocks) if (b.type === 'p') b.type = 'quote';
  return blocks.filter((b) => b.runs.some((r) => r.text.trim()));
}

export interface Letterhead { title: string; header?: string | null; footer?: string | null }

/** Exporta PDF (A4, margens de 2,5 cm, numeração de páginas). */
export function toPdf(html: string, lh: Letterhead): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 72, bottom: 72, left: 72, right: 72 }, bufferPages: true, info: { Title: lh.title, Producer: 'THEMIS', Creator: 'THEMIS' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const size = { h1: 16, h2: 14, h3: 12.5, p: 11.5, li: 11.5, quote: 11 } as const;
    for (const b of toBlocks(html)) {
      const indent = b.type === 'li' ? 18 : b.type === 'quote' ? 36 : 0;
      const align = b.align ?? (b.type.startsWith('h') ? 'left' : 'justify');
      const runs = b.prefix ? [{ text: b.prefix }, ...b.runs] : b.runs;
      doc.fontSize(size[b.type]);
      runs.forEach((r, i) => {
        const bold = r.bold || b.type.startsWith('h');
        const font = bold && r.italic ? 'Helvetica-BoldOblique' : bold ? 'Helvetica-Bold' : r.italic || b.type === 'quote' ? 'Helvetica-Oblique' : 'Helvetica';
        doc.font(font).text(r.text, { continued: i < runs.length - 1, underline: !!r.underline, align, indent: i === 0 ? indent : 0, lineGap: 3 });
      });
      doc.moveDown(b.type.startsWith('h') ? 0.6 : 0.5);
    }
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.fontSize(8).font('Helvetica').fillColor('#555555');
      if (lh.header) doc.text(lh.header, 72, 36, { width: doc.page.width - 144, align: 'center' });
      const foot = [lh.footer, `Página ${i + 1} de ${range.count}`].filter(Boolean).join('  ·  ');
      doc.text(foot, 72, doc.page.height - 48, { width: doc.page.width - 144, align: 'center' });
      doc.page.margins.bottom = bottom;
      doc.fillColor('black');
    }
    doc.end();
  });
}

/** Exporta DOCX editável. */
export async function toDocx(html: string, lh: Letterhead): Promise<Buffer> {
  const AL = { left: AlignmentType.LEFT, right: AlignmentType.RIGHT, center: AlignmentType.CENTER, justify: AlignmentType.JUSTIFIED } as const;
  const HL = { h1: HeadingLevel.HEADING_1, h2: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3 } as const;
  const paragraphs = toBlocks(html).map((b) => {
    const runs = (b.prefix ? [{ text: b.prefix } as Run, ...b.runs] : b.runs).flatMap((r) =>
      r.text.split('\n').map((t, i) => new TextRun({ text: t, bold: r.bold, italics: r.italic, underline: r.underline ? {} : undefined, break: i > 0 ? 1 : undefined })));
    return new Paragraph({
      children: runs,
      heading: b.type in HL ? HL[b.type as keyof typeof HL] : undefined,
      alignment: AL[b.align ?? (b.type.startsWith('h') ? 'left' : 'justify')],
      indent: b.type === 'li' ? { left: 360 } : b.type === 'quote' ? { left: 720 } : undefined,
      spacing: { after: 160, line: 300 },
    });
  });
  const doc = new DocxDocument({
    creator: 'THEMIS',
    title: lh.title,
    styles: { default: { document: { run: { font: 'Arial', size: 23 } } } },
    sections: [{
      properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      headers: lh.header ? { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: lh.header, size: 16 })] })] }) } : undefined,
      footers: lh.footer ? { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: lh.footer, size: 16 })] })] }) } : undefined,
      children: paragraphs,
    }],
  });
  return Packer.toBuffer(doc);
}
