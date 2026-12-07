'use client';

import { useEffect, useId, useState } from 'react';
import { api } from '@/lib/api';

/** Seleção de contato com busca (evita duplicar pessoas). */
export function ContactPicker({ label, value, onChange, required }: { label: string; value: string; onChange: (id: string, name?: string) => void; required?: boolean }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState<any[]>([]);
  const [chosen, setChosen] = useState<string>('');
  useEffect(() => {
    if (value && !chosen) api(`/contacts/${value}`).then((r) => setChosen(r.contact?.name ?? '')).catch(() => {});
  }, [value, chosen]);
  useEffect(() => {
    if (q.length < 2) { setOpts([]); return; }
    const t = setTimeout(() => api(`/contacts?q=${encodeURIComponent(q)}&pageSize=8`).then((r) => setOpts(r.rows)).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 dark:text-slate-200">{label}{required && <span className="text-critical" aria-hidden> *</span>}</label>
      {value && chosen ? (
        <div className="flex items-center justify-between rounded-lg border border-slate-300 px-3 py-2 text-sm">
          <span>{chosen}</span><button type="button" className="text-xs text-action" onClick={() => { onChange(''); setChosen(''); }}>Trocar</button>
        </div>
      ) : (
        <>
          <input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Digite nome, CPF/CNPJ ou e-mail" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" autoComplete="off" />
          {opts.length > 0 && (
            <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white text-sm shadow dark:border-slate-700 dark:bg-slate-900">
              {opts.map((o) => <li key={o.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => { onChange(o.id, o.name); setChosen(o.name); setQ(''); }}>{o.name} <span className="text-xs text-slate-500">{o.kind}</span></button></li>)}
            </ul>
          )}
          {q.length >= 2 && !opts.length && <p className="text-xs text-slate-500">Nenhum contato. <a className="text-action underline" href="/contatos/novo" target="_blank">Cadastrar</a></p>}
        </>
      )}
    </div>
  );
}
