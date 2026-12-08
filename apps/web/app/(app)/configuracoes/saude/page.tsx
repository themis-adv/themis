'use client';

import { Badge, Card, ErrorBox, Loading, PageHeader, Table, useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';

// 20.05 Saúde das integrações e da fila.
export default function HealthPage() {
  const r = useApi('/saas/health');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const h = r.data;
  const kv = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${label(k)}: ${v}`).join(' · ') || '—';
  return (
    <>
      <PageHeader title="Saúde do sistema" subtitle={<button className="text-action hover:underline" onClick={r.reload}>Atualizar</button>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Conectores (24 h)">
          {!Object.keys(h.connectors24h).length ? <p className="text-sm text-slate-500">Nenhuma execução nas últimas 24 h.</p> : (
            <Table head={['Conector', 'OK', 'Erro']}>{Object.entries(h.connectors24h).map(([k, v]: any) => <tr key={k}><td>{k}</td><td>{v.ok}</td><td>{v.erro ? <Badge tone="critico">{v.erro}</Badge> : 0}</td></tr>)}</Table>
          )}
        </Card>
        <Card title="Filas">
          <dl className="space-y-2 text-sm">
            <div><dt className="text-slate-500">Entregas (automações e webhooks)</dt><dd>{kv(h.deliveries)}</dd></div>
            <div><dt className="text-slate-500">Eventos aguardando processamento</dt><dd>{h.eventsWaiting}</dd></div>
            <div><dt className="text-slate-500">Retornos de provedores (assinatura/cobrança)</dt><dd>pendentes {h.providerEvents.pending} · com falha {h.providerEvents.failed}</dd></div>
            <div><dt className="text-slate-500">OABs monitoradas</dt><dd>{kv(h.oabs)}</dd></div>
            <div><dt className="text-slate-500">Worker</dt><dd>{h.worker}</dd></div>
          </dl>
          {h.queues && <div className="mt-4"><p className="text-sm font-medium">Redis: {h.queues.ok ? 'conectado' : 'indisponível'}</p>
            <Table head={['Fila', 'Aguardando', 'Ativas', 'Falhas']}>{h.queues.queues.map((q: any) => <tr key={q.name}><td>{q.name}</td><td>{q.waiting ?? '—'}</td><td>{q.active ?? '—'}</td><td>{q.failed ?? '—'}</td></tr>)}</Table></div>}
        </Card>
        <Card title="Webhooks">
          {!h.webhooks.length ? <p className="text-sm text-slate-500">Nenhum webhook.</p> : <Table head={['URL', 'Situação', 'Falhas']}>{h.webhooks.map((w: any) => <tr key={w.id}><td className="break-all">{w.url}</td><td>{w.active ? 'Ativo' : 'Pausado'}</td><td>{w.failures}</td></tr>)}</Table>}
        </Card>
        <Card title="API (desde o início do processo)">
          <p className="text-sm">Desde {fmtDate(h.http.since, true)}: {h.http.requests} requisições, {h.http.errors5xx} erros 5xx, média {h.http.avgMs} ms.</p>
        </Card>
      </div>
    </>
  );
}
