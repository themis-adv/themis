/** Leitura de extratos bancários (15.11): OFX (SGML/XML) e CSV simples (data;descrição;valor). */
export interface StatementRow { date: string; amount: string; description: string; fitId?: string }

export function parseStatement(filename: string, text: string): StatementRow[] {
  return /\.ofx$/i.test(filename) || /<OFX>/i.test(text) ? parseOfx(text) : parseCsv(text);
}

const money = (raw: string) => {
  let s = raw.trim().replace(/[R$\s]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s) * 100);
  return `${n < 0 ? '-' : ''}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, '0')}`;
};

function parseOfx(text: string): StatementRow[] {
  const out: StatementRow[] = [];
  const tag = (block: string, t: string) => block.match(new RegExp(`<${t}>([^<\\r\\n]*)`, 'i'))?.[1]?.trim() ?? '';
  for (const m of text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)) {
    const b = m[1];
    const d = tag(b, 'DTPOSTED');
    const amount = money(tag(b, 'TRNAMT'));
    if (!/^\d{8}/.test(d) || !amount || amount === '0.00') continue;
    out.push({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, amount, description: tag(b, 'MEMO') || tag(b, 'NAME') || 'Lançamento', fitId: tag(b, 'FITID') || undefined });
  }
  return out;
}

function parseCsv(text: string): StatementRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const out: StatementRow[] = [];
  for (const line of lines) {
    const cols = splitCsv(line, sep);
    if (cols.length < 3) continue;
    const [d, desc, val] = cols;
    let date: string | null = null;
    const br = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (br) date = `${br[3]}-${br[2]}-${br[1]}`;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(d)) date = d;
    const amount = money(val);
    if (!date || !amount || amount === '0.00') continue; // cabeçalho ou linha inválida
    out.push({ date, amount, description: desc || 'Lançamento' });
  }
  return out;
}

function splitCsv(line: string, sep: string) {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === sep && !q) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}
