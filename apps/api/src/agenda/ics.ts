/** Geração de iCalendar (RFC 5545) para exportação somente-leitura da agenda. */
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const dateOnly = (s: string) => s.replace(/-/g, '');

/** Quebra linhas em 75 octetos (RFC 5545 §3.1). */
function fold(line: string) {
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > 74) { out.push(cur); cur = ' ' + ch; } else cur += ch;
  }
  out.push(cur);
  return out.join('\r\n');
}

export interface IcsItem { uid: string; title: string; description?: string | null; location?: string | null; url?: string | null; start: Date | string; end: Date | string; allDay?: boolean; status?: 'CONFIRMED' | 'CANCELLED'; updated: Date }

export function buildIcs(name: string, items: IcsItem[]) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//THEMIS//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`];
  for (const i of items) {
    lines.push('BEGIN:VEVENT', `UID:${i.uid}`, `DTSTAMP:${stamp(i.updated)}`);
    if (i.allDay) lines.push(`DTSTART;VALUE=DATE:${dateOnly(String(i.start))}`, `DTEND;VALUE=DATE:${dateOnly(String(i.end))}`);
    else lines.push(`DTSTART:${stamp(new Date(i.start))}`, `DTEND:${stamp(new Date(i.end))}`);
    lines.push(`SUMMARY:${esc(i.title)}`);
    if (i.description) lines.push(`DESCRIPTION:${esc(i.description)}`);
    if (i.location) lines.push(`LOCATION:${esc(i.location)}`);
    if (i.url) lines.push(`URL:${i.url}`);
    lines.push(`STATUS:${i.status ?? 'CONFIRMED'}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
