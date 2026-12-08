'use client';

import { use, useRef, useState } from 'react';
import { Button, Textarea, useApi } from '@/components/ui';
import { api, fmtDate, kb } from '@/lib/api';

// 13.06 Página pública do link compartilhado: só os documentos incluídos, por tempo limitado.
export default function SharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const r = useApi(`/public/shares/${token}`);
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const f = file.current?.files?.[0];
    if (!f) return;
    const form = new FormData();
    form.append('file', f);
    form.append('note', note);
    setBusy(true);
    try { await api(`/public/shares/${token}/upload`, { form }); setMsg({ ok: true, text: 'Arquivo recebido pelo escritório.' }); setNote(''); if (file.current) file.current.value = ''; r.reload(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <p className="text-sm font-semibold tracking-[0.2em] text-navy">THEMIS</p>
      {r.loading ? <p role="status" className="mt-6 text-sm">Carregando…</p> : r.error ? (
        <div className="mt-6 rounded-lg border border-slate-200 p-6">
          <h1 className="text-lg font-semibold">{r.error.status === 410 ? 'Este link expirou ou foi revogado' : 'Link inválido'}</h1>
          <p className="mt-2 text-sm text-slate-600">Peça um novo link ao escritório.</p>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          <div>
            <h1 className="text-xl font-semibold">{r.data.title}</h1>
            <p className="text-sm text-slate-600">Enviado por {r.data.organization} · disponível até {fmtDate(r.data.expiresAt, true)}</p>
          </div>
          {r.data.documents.length > 0 && (
            <section aria-labelledby="docs-h" className="rounded-lg border border-slate-200">
              <h2 id="docs-h" className="border-b border-slate-200 px-4 py-2 text-sm font-semibold">Documentos</h2>
              <ul className="divide-y divide-slate-100">{r.data.documents.map((d: any) => (
                <li key={d.id} className="flex items-center justify-between px-4 py-3 text-sm">
                  <span>{d.title}<span className="block text-xs text-slate-500">{d.filename} · {kb(d.size)}</span></span>
                  <a className="rounded-lg border border-slate-300 px-3 py-1.5" href={`/api/public/shares/${token}/documents/${d.id}`}>Baixar</a>
                </li>
              ))}</ul>
            </section>
          )}
          {r.data.allowUpload && (
            <section aria-labelledby="up-h" className="space-y-3 rounded-lg border border-slate-200 p-4">
              <h2 id="up-h" className="text-sm font-semibold">Enviar arquivos ao escritório</h2>
              <input ref={file} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.odt,.txt" aria-label="Arquivo" className="text-sm" />
              <Textarea label="Mensagem (opcional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              <Button loading={busy} onClick={send}>Enviar</Button>
              {msg && <p role="status" className={msg.ok ? 'text-sm text-emerald-700' : 'text-sm text-critical'}>{msg.text}</p>}
              {r.data.received?.length > 0 && <p className="text-xs text-slate-500">Já recebidos: {r.data.received.map((x: any) => `${x.title} (${fmtDate(x.at, true)})`).join('; ')}</p>}
            </section>
          )}
          <p className="text-xs text-slate-500">Este link é pessoal. Não o encaminhe. Cada acesso é registrado.</p>
        </div>
      )}
    </main>
  );
}
