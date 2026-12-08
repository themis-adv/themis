'use client';

import { Badge, Card, ErrorBox, KV, Loading, PageHeader, Table, useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';
import { ProviderCard } from '@/components/provider-card';

const TONE: Record<string, 'green' | 'atencao' | 'neutral' | 'critico'> = { disponivel: 'green', nao_configurado: 'atencao', nao_suportado: 'neutral', planejado: 'neutral', erro: 'critico' };

// 08.01 Catálogo de integrações e saúde dos conectores
export default function Integrations() {
  const r = useApi('/integrations');
  const runs = useApi('/integrations/runs');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const dj = r.data.connectors.find((c: any) => c.key === 'datajud');
  const others = r.data.connectors.filter((c: any) => !['datajud', 'zapsign', 'asaas'].includes(c.key));
  return (
    <>
      <PageHeader title="Integrações" subtitle="O que está conectado de verdade, o que falta configurar e o que ainda não é suportado." />
      <div className="space-y-6">
        <Card title={<>{dj.name} <Badge tone={TONE[dj.status]}>{label(dj.status)}</Badge></>}>
          <KV items={[['Método', dj.method], ['Escopo', dj.scope], ['Última consulta bem-sucedida', dj.lastSuccessAt ? fmtDate(dj.lastSuccessAt, true) : 'Nenhuma'],
            ['Verificado ao vivo', dj.liveVerified ? 'Sim' : 'Não'], ['Consulta por CNJ', dj.features.consultaCnj ? 'Sim' : 'Não'], ['Monitoramento', dj.features.monitoramento ? 'Sim' : 'Não'], ['Busca por OAB', 'Não suportada'], ['Publicações', 'Via DJEN, por OAB (ver Publicações)']]} />
          {dj.status === 'nao_configurado' && <p className="mt-3 rounded bg-amber-50 p-3 text-sm text-amber-900">Configure <code>DATAJUD_API_KEY</code> no servidor com a chave pública vigente divulgada pelo CNJ. Enquanto isso, consultas e monitoramento ficam indisponíveis — nada é simulado.</p>}
          {dj.note && <p className="mt-2 text-xs text-slate-500">{dj.note}</p>}
          <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Tribunais cobertos ({dj.courts.length})</summary>
            <div className="mt-2 grid gap-x-6 text-sm sm:grid-cols-3 lg:grid-cols-5">{dj.courts.map((c: any) => <span key={c.alias}>{c.tribunal} <span className="text-xs text-slate-500">· {c.segmento}</span></span>)}</div>
            <p className="mt-2 text-xs text-slate-500">STF e CNJ não fazem parte da API pública.</p>
          </details>
        </Card>
        <div className="grid gap-6 lg:grid-cols-2"><ProviderCard provider="zapsign" /><ProviderCard provider="asaas" /></div>
        <div className="grid gap-6 md:grid-cols-3">{others.map((c: any) => (
          <Card key={c.key} title={<>{c.name} <Badge tone={TONE[c.status] ?? 'neutral'}>{label(c.status)}</Badge></>}><p className="text-sm text-slate-600">{c.scope}</p></Card>
        ))}</div>
        <Card title="Execuções recentes do conector">
          {runs.loading ? <Loading /> : runs.error ? <ErrorBox error={runs.error} /> : (
            <>
              <p className="mb-3 text-sm text-slate-600">Agendador: {runs.data.worker?.enabled ? `ativo — fila: ${Object.entries(runs.data.worker.counts).map(([k, v]) => `${k} ${v}`).join(', ')}` : 'desativado neste ambiente (defina ENABLE_WORKER=1)'}</p>
              {!runs.data.runs?.length ? <p className="text-sm text-slate-500">Nenhuma execução registrada.</p> : (
                <Table head={['Início', 'Conector', 'Processo', 'Status', 'Novas', 'Erro']}>{runs.data.runs.map((x: any) => (
                  <tr key={x.id}><td>{fmtDate(x.startedAt, true)}</td><td>{x.connector}</td><td>{x.processId ? <a className="text-action hover:underline" href={`/processos/${x.processId}`}>abrir</a> : '—'}</td>
                    <td><Badge tone={x.status === 'ok' ? 'green' : x.status === 'erro' ? 'critico' : 'neutral'}>{label(x.status)}</Badge></td><td>{x.imported ?? '—'}</td><td className="max-w-sm text-xs">{x.error ?? ''}</td></tr>
                ))}</Table>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
