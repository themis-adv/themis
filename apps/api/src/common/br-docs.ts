// Validações de documentos brasileiros

export const onlyDigits = (v: string) => (v || '').replace(/\D/g, '');

export function isValidCPF(input: string): boolean {
  const c = onlyDigits(input);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const calc = (len: number) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(c[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(c[9]) && calc(10) === Number(c[10]);
}

export function isValidCNPJ(input: string): boolean {
  const c = onlyDigits(input);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  const calc = (len: number) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((acc, wi, i) => acc + Number(c[i]) * wi, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(c[12]) && calc(13) === Number(c[13]);
}

/**
 * Número único CNJ (Resolução CNJ 65/2008): NNNNNNN-DD.AAAA.J.TR.OOOO
 * Dígito verificador: módulo 97 (ISO 7064) sobre NNNNNNN AAAA J TR OOOO DD = 1.
 */
export function isValidCNJ(input: string): boolean {
  const c = onlyDigits(input);
  if (c.length !== 20) return false;
  const n = c.slice(0, 7), dd = c.slice(7, 9), rest = c.slice(9); // AAAA J TR OOOO
  const num = n + rest + dd;
  let mod = 0;
  for (const ch of num) mod = (mod * 10 + Number(ch)) % 97;
  return mod === 1;
}

export function cnjCheckDigits(nnnnnnn: string, aaaa: string, j: string, tr: string, oooo: string): string {
  const base = `${nnnnnnn}${aaaa}${j}${tr}${oooo}00`;
  let mod = 0;
  for (const ch of base) mod = (mod * 10 + Number(ch)) % 97;
  return String(98 - mod).padStart(2, '0');
}

export function formatCNJ(input: string): string {
  const c = onlyDigits(input);
  if (c.length !== 20) return input;
  return `${c.slice(0, 7)}-${c.slice(7, 9)}.${c.slice(9, 13)}.${c.slice(13, 14)}.${c.slice(14, 16)}.${c.slice(16)}`;
}

/** Segmento J e tribunal TR → alias do endpoint DataJud (ex.: api_publica_tjsp). */
export function parseCNJ(input: string) {
  const c = onlyDigits(input);
  return { year: c.slice(9, 13), segment: c.slice(13, 14), tr: c.slice(14, 16), origin: c.slice(16) };
}
