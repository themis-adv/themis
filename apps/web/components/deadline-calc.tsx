'use client';

import { Badge } from './ui';
import { fmtIso, label } from '@/lib/api';

/** Memória de cálculo do motor de prazos: passo a passo, dias pulados, avisos e fundamentos. */
export function CalcMemory({ c }: { c: any }) {
  if (!c || !c.finalDate) return null;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-semibold text-navy dark:text-white">{fmtIso(c.finalDate)}</span>
        <Badge tone={c.status === 'definitivo' ? 'green' : 'atencao'}>{c.status === 'definitivo' ? 'Calendário conferido' : 'Provisório'}</Badge>
        <span className="text-xs text-slate-500">{c.totalDays} dia(s) {c.unit === 'uteis' ? 'úteis' : 'corridos'} · início {fmtIso(c.startDate)}{c.publicationDate ? ` · publicação ${fmtIso(c.publicationDate)}` : ''}</span>
      </div>
      {c.status !== 'definitivo' && <p className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">Provisório: o calendário forense do tribunal para {c.calendarYears?.join(', ')} ainda não foi conferido e aprovado no escritório. Confira feriados locais e suspensões antes de validar.</p>}
      {c.warnings?.length > 0 && <ul className="list-disc pl-5 text-xs text-amber-800">{c.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>}
      <details><summary className="cursor-pointer font-medium">Passo a passo ({c.steps?.length ?? 0})</summary>
        <ol className="mt-2 space-y-1 text-xs">{c.steps?.map((s: any, i: number) => <li key={i}><span className="font-mono">{fmtIso(s.date)}</span> — {s.text}</li>)}</ol>
      </details>
      {c.skipped?.length > 0 && <details><summary className="cursor-pointer font-medium">Dias não contados ({c.skipped.length})</summary>
        <ul className="mt-2 space-y-1 text-xs">{c.skipped.map((s: any, i: number) => <li key={i}><span className="font-mono">{fmtIso(s.date)}</span> — {s.reason}</li>)}</ul>
      </details>}
      {c.basis?.length > 0 && <p className="text-xs text-slate-500">Fundamentos: {c.basis.join('; ')}</p>}
      <p className="text-xs text-slate-500">Regra: {label(c.input?.procedure)} · evento: {label(c.input?.eventType)} em {fmtIso(c.input?.eventDate)} · motor {c.engineVersion}</p>
    </div>
  );
}
