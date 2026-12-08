'use client';

import { useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label } from '@/lib/api';

const D_TONE: Record<string, 'green' | 'atencao' | 'critico' | 'neutral'> = { ok: 'green', pendente: 'atencao', falhou: 'critico', descartada: 'neutral' };

function Rules() {
  const { can } = useSession();
  const toast = useToast();
  const { options, name } = useMembers();
  const r = useApi('/saas/automations');
  const [ed, setEd] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const { rows, events, actions } = r.data;
  const edit = can('configuracoes', 'edit');
  const save = async () => {
    const params: any = ed.action === 'criar_tarefa'
      ? { title: ed.title, description: ed.description || undefined, assignTo: ed.assignTo, ...(ed.assignTo === 'fixo' ? { assigneeId: ed.assigneeId } : {}), dueInDays: Number(ed.dueInDays), priority: ed.priority }
      : { notify: ed.notify, ...(ed.notify === 'pessoas' ? { userIds: ed.userIds } : {}), message: ed.message || undefined };
    try { await api(ed.id ? `/saas/automations/${ed.id}` : '/saas/automations', { method: ed.id ? 'PUT' : 'POST', body: { name: ed.name, event: ed.event, action: ed.action, active: ed.active, params } }); toast('Automação salva'); setEd(null); r.reload(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Card title="Regras" actions={edit && <Button size="sm" onClick={() => setEd({ name: '', event: Object.keys(events)[0], action: 'criar_tarefa', active: true, title: '', description: '', assignTo: 'responsavel', assigneeId: '', dueInDays: '2', priority: 'normal', notify: 'responsavel', userIds: [], message: '' })}>Nova automação</Button>}>
      <p className="mb-3 text-xs text-slate-500">Quando o evento acontece, a ação roda em segundo plano. Falhas ficam em Entregas e podem ser reprocessadas.</p>
      {!rows.length ? <Empty title="Nenhuma automação" /> : (
        <Table head={['Nome', 'Quando', 'Então', 'Situação', '']}>{rows.map((x: any) => (
          <tr key={x.id}><td>{x.name}</td><td>{events[x.event] ?? x.event}</td><td>{actions[x.action]}{x.action === 'criar_tarefa' ? `: ${x.params.title}` : ''}{x.params.assigneeId ? ` (${name(x.params.assigneeId)})` : ''}</td><td><Badge tone={x.active ? 'green' : 'neutral'}>{x.active ? 'Ativa' : 'Pausada'}</Badge></td>
            <td className="space-x-1 whitespace-nowrap">{edit && <>
              <Button size="sm" variant="ghost" onClick={() => setEd({ ...x, ...x.params, dueInDays: String(x.params.dueInDays ?? 0), assignTo: x.params.assignTo ?? 'responsavel', notify: x.params.notify ?? 'responsavel', userIds: x.params.userIds ?? [], priority: x.params.priority ?? 'normal' })}>Editar</Button>
              <Button size="sm" variant="ghost" onClick={async () => { if (!confirm('Excluir automação?')) return; try { await api(`/saas/automations/${x.id}`, { method: 'DELETE' }); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Excluir</Button>
            </>}</td></tr>
        ))}</Table>
      )}
      <Modal wide open={!!ed} onClose={() => setEd(null)} title={ed?.id ? 'Editar automação' : 'Nova automação'} footer={<Button onClick={save}>Salvar</Button>}>
        {ed && <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Input label="Nome" required value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></div>
          <Select label="Quando" value={ed.event} onChange={(e) => setEd({ ...ed, event: e.target.value })} options={Object.entries(events).map(([k, v]) => ({ value: k, label: String(v) }))} />
          <Select label="Então" value={ed.action} onChange={(e) => setEd({ ...ed, action: e.target.value })} options={Object.entries(actions).map(([k, v]) => ({ value: k, label: String(v) }))} />
          {ed.action === 'criar_tarefa' ? <>
            <div className="sm:col-span-2"><Input label="Título da tarefa" required value={ed.title} onChange={(e) => setEd({ ...ed, title: e.target.value })} /></div>
            <div className="sm:col-span-2"><Textarea label="Descrição" value={ed.description ?? ''} onChange={(e) => setEd({ ...ed, description: e.target.value })} /></div>
            <Select label="Responsável" value={ed.assignTo} onChange={(e) => setEd({ ...ed, assignTo: e.target.value })} options={[{ value: 'responsavel', label: 'Responsável pelo registro' }, { value: 'fixo', label: 'Pessoa fixa' }]} />
            {ed.assignTo === 'fixo' && <Select label="Pessoa" value={ed.assigneeId ?? ''} onChange={(e) => setEd({ ...ed, assigneeId: e.target.value })} options={options} placeholder="Selecione" />}
            <Input label="Prazo (dias após o evento)" type="number" min={0} value={ed.dueInDays} onChange={(e) => setEd({ ...ed, dueInDays: e.target.value })} />
            <Select label="Prioridade" value={ed.priority} onChange={(e) => setEd({ ...ed, priority: e.target.value })} options={['baixa', 'normal', 'alta', 'urgente'].map((v) => ({ value: v, label: label(v) }))} />
          </> : <>
            <Select label="Notificar" value={ed.notify} onChange={(e) => setEd({ ...ed, notify: e.target.value })} options={[{ value: 'responsavel', label: 'Responsável pelo registro' }, { value: 'pessoas', label: 'Pessoas escolhidas' }]} />
            <Input label="Mensagem" value={ed.message ?? ''} onChange={(e) => setEd({ ...ed, message: e.target.value })} />
            {ed.notify === 'pessoas' && <fieldset className="sm:col-span-2"><legend className="text-sm font-medium">Pessoas</legend>{options.map((o) => <Checkbox key={o.value} label={o.label} checked={ed.userIds.includes(o.value)} onChange={(e) => setEd({ ...ed, userIds: e.target.checked ? [...ed.userIds, o.value] : ed.userIds.filter((x: string) => x !== o.value) })} />)}</fieldset>}
          </>}
          <div className="sm:col-span-2"><Checkbox label="Ativa" checked={ed.active} onChange={(e) => setEd({ ...ed, active: e.target.checked })} /></div>
        </div>}
      </Modal>
    </Card>
  );
}

function Deliveries() {
  const { can } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const r = useApi(`/saas/deliveries${status ? `?status=${status}` : ''}`);
  return (
    <Card title="Entregas" actions={<Select label="Situação" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'Todas' }, ...['pendente', 'ok', 'falhou', 'descartada'].map((v) => ({ value: v, label: label(v) }))]} />}>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data.rows.length ? <Empty title="Nenhuma entrega" /> : (
        <Table head={['Quando', 'Evento', 'Destino', 'Tentativas', 'Situação', 'Detalhe', '']}>{r.data.rows.map((d: any) => (
          <tr key={d.id}><td>{fmtDate(d.createdAt, true)}</td><td>{d.event?.type ?? '—'}</td><td>{d.target === 'webhook' ? 'Webhook' : 'Automação'}</td><td>{d.attempts}</td>
            <td><Badge tone={D_TONE[d.status]}>{label(d.status)}</Badge></td><td className="max-w-xs truncate text-xs" title={d.error ?? ''}>{d.error ?? (d.responseStatus ? `HTTP ${d.responseStatus}` : '')}</td>
            <td>{can('configuracoes', 'edit') && ['falhou', 'descartada'].includes(d.status) && <Button size="sm" variant="ghost" onClick={async () => { try { await api(`/saas/deliveries/${d.id}/retry`, { body: {} }); toast('Reenfileirada'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Reprocessar</Button>}</td></tr>
        ))}</Table>
      )}
    </Card>
  );
}

// 20.01/20.02 Automações por evento e fila de entregas com reprocessamento.
export default function AutomationsPage() {
  const [tab, setTab] = useState('regras');
  return (
    <>
      <PageHeader title="Automações" />
      <Tabs tabs={[{ key: 'regras', label: 'Regras' }, { key: 'entregas', label: 'Entregas e falhas' }]} value={tab} onChange={setTab} />
      {tab === 'regras' ? <Rules /> : <Deliveries />}
    </>
  );
}
