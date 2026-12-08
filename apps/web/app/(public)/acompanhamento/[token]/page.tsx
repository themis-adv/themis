'use client';

import { use } from 'react';
import { useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';

// 16.03 Link de visão restrita: só as seções marcadas pelo escritório, até a validade.
export default function TrackingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const r = useApi(`/public/case-links/${token}`);
  const d = r.data;
  return (
    <main id="conteudo" className="mx-auto max-w-2xl px-4 py-10">
      <p className="text-sm font-semibold tracking-[0.2em] text-navy">THEMIS</p>
      {r.loading ? <p role="status" className="mt-6 text-sm">Carregando…</p> : r.error ? (
        <div className="mt-6 rounded-lg border border-slate-200 p-6">
          <h1 className="text-lg font-semibold">Link inválido ou expirado</h1>
          <p className="mt-2 text-sm text-slate-600">Peça um novo link ao escritório.</p>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          <div>
            <h1 className="text-xl font-semibold">{d.title}</h1>
            <p className="text-sm text-slate-600">Compartilhado por {d.organization} · disponível até {fmtDate(d.expiresAt, true)}</p>
          </div>
          {d.status && (
            <section className="rounded-lg border border-slate-200 p-4 text-sm">
              <h2 className="mb-1 font-semibold">Situação</h2>
              {d.status.process && <p>{[d.status.process.className, d.status.process.court].filter(Boolean).join(' · ')} — {label(d.status.process.status)}</p>}
              {d.status.case && <p>Caso: {label(d.status.case.status)}</p>}
            </section>
          )}
          {d.events && (
            <section className="rounded-lg border border-slate-200 p-4 text-sm">
              <h2 className="mb-1 font-semibold">Próximas audiências e perícias</h2>
              {!d.events.length ? <p className="text-slate-500">Nada agendado.</p> : <ul className="space-y-1">{d.events.map((e: any, i: number) => <li key={i}>{fmtDate(e.startsAt, true)} — {e.title} ({label(e.type)})</li>)}</ul>}
            </section>
          )}
          {d.updates && (
            <section className="rounded-lg border border-slate-200 p-4 text-sm">
              <h2 className="mb-2 font-semibold">Andamentos</h2>
              {!d.updates.length ? <p className="text-slate-500">Nenhum andamento publicado.</p> : <ul className="space-y-3">{d.updates.map((u: any, i: number) => <li key={i}><p className="text-xs text-slate-500">{fmtDate(u.publishedAt, true)}</p><p className="font-medium">{u.title}</p><p className="whitespace-pre-line text-slate-700">{u.body}</p></li>)}</ul>}
            </section>
          )}
          {d.documents.length > 0 && (
            <section className="rounded-lg border border-slate-200 p-4 text-sm">
              <h2 className="mb-2 font-semibold">Documentos</h2>
              <ul className="divide-y divide-slate-100">{d.documents.map((x: any) => <li key={x.id} className="flex justify-between py-2"><span>{x.title}</span><a className="text-action hover:underline" href={`/api/public/case-links/${token}/documents/${x.id}`}>Baixar</a></li>)}</ul>
            </section>
          )}
          <p className="text-xs text-slate-500">Resumo preparado pelo escritório; não substitui a consulta aos autos. Não compartilhe este link.</p>
        </div>
      )}
    </main>
  );
}
