'use client';

import { useEffect, useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, ErrorBox, Input, Loading, PageHeader, Pagination, Select, Table, Tabs, useApi, useToast } from '@/components/ui';
import { fmtDate, api } from '@/lib/api';

function Usage({ g }: { g: any }) {
  const rows = (m: Record<string, any>, name: (k: string) => string) => Object.entries(m).map(([k, v]) => <tr key={k}><td>{name(k)}</td><td>{v.calls}</td><td>{v.tokens.toLocaleString('pt-BR')}</td><td>{v.errors}</td></tr>);
  const pct = g.month.limit ? Math.min(100, Math.round((g.month.tokens / g.month.limit) * 100)) : null;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Consumo do mês" className="lg:col-span-2">
        <p className="text-sm">{g.month.calls} chamadas · {g.month.tokens.toLocaleString('pt-BR')} tokens{g.month.limit ? ` de ${g.month.limit.toLocaleString('pt-BR')} do plano` : ' (sem limite no plano)'}</p>
        {pct != null && <div className="mt-2 h-2 rounded bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Consumo do limite mensal"><div className={`h-2 rounded ${pct >= 90 ? 'bg-red-500' : 'bg-action'}`} style={{ width: `${pct}%` }} /></div>}
        <p className="mt-3 text-xs text-slate-500">Provedor: {g.provider.name} · {g.provider.configured ? `modelo ${g.provider.model}` : 'não configurado (ANTHROPIC_API_KEY)'} · versão dos prompts {g.provider.promptVersion}</p>
      </Card>
      <Card title="Por função"><Table head={['Função', 'Chamadas', 'Tokens', 'Erros']}>{rows(g.byFeature, (k) => g.features[k] ?? (k === 'triagem_publicacao' ? 'Triagem de publicação' : k))}</Table></Card>
      <Card title="Por modelo"><Table head={['Modelo', 'Chamadas', 'Tokens', 'Erros']}>{rows(g.byModel, (k) => k || '—')}</Table></Card>
      <Card title="Por pessoa"><Table head={['Pessoa', 'Chamadas', 'Tokens', 'Erros']}>{g.byUser.map((u: any) => <tr key={u.userId}><td>{u.name}</td><td>{u.calls}</td><td>{u.tokens.toLocaleString('pt-BR')}</td><td>{u.errors}</td></tr>)}</Table></Card>
      <Card title="Por equipe"><Table head={['Equipe', 'Chamadas', 'Tokens', 'Erros']}>{g.byTeam.map((t: any) => <tr key={t.teamId}><td>{t.name}</td><td>{t.calls}</td><td>{t.tokens.toLocaleString('pt-BR')}</td><td>{t.errors}</td></tr>)}</Table></Card>
    </div>
  );
}

function Settings({ g, onSaved }: { g: any; onSaved: () => void }) {
  const { can } = useSession();
  const toast = useToast();
  const [s, setS] = useState({ disabled: [] as string[], retentionDays: '', sendDocuments: false });
  useEffect(() => { setS({ disabled: g.settings.disabled, retentionDays: g.settings.retentionDays ? String(g.settings.retentionDays) : '', sendDocuments: g.settings.sendDocuments }); }, [g]);
  const edit = can('configuracoes', 'edit');
  return (
    <Card title="Políticas">
      <p className="mb-4 rounded bg-blue-50 p-3 text-sm text-blue-900">{g.dataNotice}</p>
      <fieldset className="space-y-1"><legend className="text-sm font-medium">Funções liberadas</legend>
        {Object.entries(g.features).map(([k, v]) => <Checkbox key={k} disabled={!edit} label={String(v)} checked={!s.disabled.includes(k)} onChange={(e) => setS({ ...s, disabled: e.target.checked ? s.disabled.filter((x) => x !== k) : [...s.disabled, k] })} />)}
      </fieldset>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Input label="Guardar resultados por (dias)" type="number" min={30} max={3650} disabled={!edit} value={s.retentionDays} onChange={(e) => setS({ ...s, retentionDays: e.target.value })} hint="Vazio = enquanto o registro existir. Depois do prazo, a saída é apagada e fica só o registro de uso." />
      </div>
      <div className="mt-3"><Checkbox disabled={!edit} label="Permitir enviar conteúdo de documentos à IA (peças e perguntas)" checked={s.sendDocuments} onChange={(e) => setS({ ...s, sendDocuments: e.target.checked })} /></div>
      {edit && <div className="mt-4"><Button onClick={async () => {
        try { await api('/ai/settings', { method: 'PUT', body: { disabled: s.disabled, retentionDays: s.retentionDays ? Number(s.retentionDays) : null, sendDocuments: s.sendDocuments } }); toast('Políticas salvas'); onSaved(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Salvar</Button></div>}
    </Card>
  );
}

function Logs({ features }: { features: Record<string, string> }) {
  const { options, name } = useMembers();
  const [f, setF] = useState({ kind: '', userId: '', page: 1 });
  const r = useApi(`/ai/logs?page=${f.page}&pageSize=25${f.kind ? `&kind=${f.kind}` : ''}${f.userId ? `&userId=${f.userId}` : ''}`);
  return (
    <Card title="Registro de uso" actions={<div className="flex gap-2">
      <Select label="Função" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, page: 1 })} options={[{ value: '', label: 'Todas' }, ...Object.entries(features).map(([k, v]) => ({ value: k, label: v }))]} />
      <Select label="Pessoa" value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value, page: 1 })} options={[{ value: '', label: 'Todas' }, ...options]} />
    </div>}>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : <>
        <Table head={['Quando', 'Função', 'Pessoa', 'Modelo', 'Tokens', 'Situação', 'Revisão']}>{r.data.rows.map((x: any) => (
          <tr key={x.id}><td>{fmtDate(x.createdAt, true)}</td><td>{features[x.kind] ?? x.kind}</td><td>{name(x.createdById)}</td><td className="text-xs">{x.model}</td><td>{x.tokens}</td>
            <td>{x.status === 'erro' ? <Badge tone="critico" >Erro</Badge> : <Badge>{x.status}</Badge>}</td><td>{x.decidedAt ? fmtDate(x.decidedAt, true) : '—'}</td></tr>
        ))}</Table>
        <Pagination page={f.page} pageSize={25} total={r.data.total} onPage={(p) => setF({ ...f, page: p })} />
      </>}
    </Card>
  );
}

// 17.08 Governança da IA: consumo, políticas e registro de uso.
export default function AiGovernance() {
  const g = useApi('/ai/governance');
  const [tab, setTab] = useState('consumo');
  if (g.loading) return <Loading />;
  if (g.error) return <ErrorBox error={g.error} onRetry={g.reload} />;
  return (
    <>
      <PageHeader title="Inteligência artificial" subtitle="Toda saída da IA é sugestão: só vale depois de revisada por uma pessoa." />
      <Tabs tabs={[{ key: 'consumo', label: 'Consumo' }, { key: 'politicas', label: 'Políticas' }, { key: 'registro', label: 'Registro de uso' }]} value={tab} onChange={setTab} />
      {tab === 'consumo' && <Usage g={g.data} />}
      {tab === 'politicas' && <Settings g={g.data} onSaved={g.reload} />}
      {tab === 'registro' && <Logs features={g.data.features} />}
    </>
  );
}
