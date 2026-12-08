'use client';

import { useEffect, useId, useState } from 'react';
import { api, procNumber } from '@/lib/api';

/** Busca de processo visível ao usuário (número CNJ ou parte do número). */
export function ProcessSearch({ label, value, onChange, endpoint = '/publications/process-search' }: { label: string; value: string; onChange: (id: string, text?: string) => void; endpoint?: string }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState<any[]>([]);
  const [chosen, setChosen] = useState('');
  useEffect(() => {
    if (q.trim().length < 2) { setOpts([]); return; }
    const t = setTimeout(() => api(`${endpoint}?q=${encodeURIComponent(q.trim())}`).then((r) => setOpts(Array.isArray(r) ? r : r.rows ?? [])).catch(() => setOpts([])), 250);
    return () => clearTimeout(t);
  }, [q, endpoint]);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 dark:text-slate-200">{label}</label>
      {value ? (
        <div className="flex items-center justify-between rounded-lg border border-slate-300 px-3 py-2 text-sm">
          <span>{chosen || 'Processo selecionado'}</span>
          <button type="button" className="text-xs text-action" onClick={() => { onChange(''); setChosen(''); }}>Trocar</button>
        </div>
      ) : (
        <>
          <input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número do processo (CNJ)" autoComplete="off"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" />
          {opts.length > 0 && (
            <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white text-sm shadow dark:bg-slate-900">
              {opts.map((p) => (
                <li key={p.id}>
                  <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                    onClick={() => { const t = `${procNumber(p)}${p.court ? ` · ${p.court}` : ''}`; setChosen(t); onChange(p.id, t); setQ(''); setOpts([]); }}>
                    {procNumber(p)} <span className="text-xs text-slate-500">{[p.court, p.organ].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
