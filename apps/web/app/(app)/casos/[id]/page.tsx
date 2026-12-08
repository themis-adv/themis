'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AccessEditor } from '@/components/access-editor';
import { AiPanel } from '@/components/ai-panel';
import { ClosureModal } from '@/components/closure';
import { ContactPicker } from '@/components/contact-picker';
import { LinkedContracts, LinkedDocuments, LinkedFinance, LinkedWork } from '@/components/linked';
import { useMembers } from '@/components/members';
import { blankProcess, ProcessFields, toProcessBody } from '@/components/process-fields';
import { PortalUpdates } from '@/components/portal-staff';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Empty, ErrorBox, fieldErrors, History, Input, KV, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, brl, fmtDate, label, procNumber } from '@/lib/api';

const TRANSITIONS: Record<string, string[]> = { aberto: ['em_andamento', 'suspenso', 'concluido'], em_andamento: ['aberto', 'suspenso', 'concluido'], suspenso: ['em_andamento', 'concluido'], concluido: ['arquivado', 'em_andamento'], arquivado: ['em_andamento'] };

// Pasta digital do caso (06.02)
export default function CaseDetail() {
  const { id } = useParams<{ id: string }>();
  const { me, can } = useSession();
  const toast = useToast();
  const { name } = useMembers();
  const r = useApi(`/cases/${id}`);
  const teams = useApi('/teams');
  const [tab, setTab] = useState('resumo');
  const [status, setStatus] = useState<any>(null);
  const [jud, setJud] = useState<any>(null);
  const [closing, setClosing] = useState(false);
  const [party, setParty] = useState<any>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { case: c, client, parties, processes, hiddenProcesses, attendances, grants, history } = r.data;
  const tabs = [
    { key: 'resumo', label: 'Resumo' }, { key: 'partes', label: 'Partes', count: parties.length }, { key: 'processos', label: 'Processos', count: processes.length },
    { key: 'atividades', label: 'Atividades' }, { key: 'documentos', label: 'Documentos' }, { key: 'atendimento', label: 'Atendimento', count: attendances.length },
    { key: 'honorarios', label: 'Honorários' },
    ...(can('portal', 'view') ? [{ key: 'portal', label: 'Portal do cliente' }] : []), ...(can('ia', 'create') ? [{ key: 'ia', label: 'IA' }] : []),
    { key: 'acesso', label: 'Acesso' }, { key: 'historico', label: 'Histórico' },
  ];
  return (
    <>
      <PageHeader back={{ href: '/casos', label: 'Casos' }} title={<>#{c.number} {c.title}</>}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone="blue">{label(c.status)}</Badge><span>Cliente: <Link className="text-action hover:underline" href={`/contatos/${client.id}`}>{client.name}</Link></span><span>· {label(c.visibility)}</span></span>}
        actions={can('casos', 'edit') && <>
          {can('processos', 'create') && !['concluido', 'arquivado'].includes(c.status) && <Button variant="secondary" onClick={() => setJud({ ...blankProcess(c.responsibleId), area: c.area ?? '', filedAt: '' })}>Judicializar</Button>}
          {!['concluido', 'arquivado'].includes(c.status) && <Button variant="secondary" onClick={() => setClosing(true)}>Concluir caso</Button>}
          <Button onClick={() => setStatus({ status: TRANSITIONS[c.status].filter((s) => s !== 'concluido')[0], reason: '', summary: '' })}>Alterar status</Button>
        </>} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'resumo' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Dados"><KV items={[['Área', c.area], ['Responsável', name(c.responsibleId)], ['Criado em', fmtDate(c.createdAt, true)], ['Etiquetas', c.tags?.join(', ') || null], ['Origem', c.originLeadId ? <Link className="text-action underline" href={`/crm/leads/${c.originLeadId}`}>lead</Link> : 'Cadastro direto'], ['Motivo do status', c.statusReason]]} />
            {c.objective && <><h3 className="mt-4 text-sm font-semibold">Objetivo</h3><p className="whitespace-pre-wrap text-sm">{c.objective}</p></>}
            {c.description && <><h3 className="mt-4 text-sm font-semibold">Descrição</h3><p className="whitespace-pre-wrap text-sm">{c.description}</p></>}
            {c.closedSummary && <><h3 className="mt-4 text-sm font-semibold">Resumo final</h3><p className="whitespace-pre-wrap text-sm">{c.closedSummary}</p></>}
          </Card>
          <Card title="Processos vinculados">{!processes.length ? <p className="text-sm text-slate-500">Caso extrajudicial (sem processo).</p> : (
            <ul className="space-y-2 text-sm">{processes.map((p: any) => <li key={p.id}><Link className="text-action hover:underline" href={`/processos/${p.id}`}>{procNumber(p)}</Link> {p.isPrimary && <Badge>Principal</Badge>} <span className="text-slate-500">{label(p.status)}</span></li>)}</ul>
          )}{hiddenProcesses > 0 && <p className="mt-2 text-xs text-slate-500">{hiddenProcesses} processo(s) restrito(s) não exibido(s).</p>}</Card>
        </div>
      )}
      {tab === 'partes' && (
        <Card actions={can('casos', 'edit') && <Button size="sm" onClick={() => setParty({ contactId: '', role: 'parte_contraria' })}>Adicionar</Button>}>
          <Table head={['Pessoa', 'Papel', '']}>{parties.map((p: any) => (
            <tr key={p.id}><td><Link className="text-action hover:underline" href={`/contatos/${p.contactId}`}>{p.contact?.name}</Link></td><td>{label(p.role)}</td>
              <td>{can('casos', 'edit') && !(p.role === 'cliente' && p.contactId === c.clientId) && <Button size="sm" variant="ghost" onClick={async () => { try { await api(`/cases/${id}/parties/${p.id}`, { method: 'DELETE' }); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Remover</Button>}</td></tr>
          ))}</Table>
        </Card>
      )}
      {tab === 'processos' && (!processes.length ? <Empty title="Nenhum processo">Use “Judicializar” para vincular um processo preservando documentos e histórico do caso.</Empty> : (
        <Table head={['Número', 'Tribunal', 'Classe', 'Relação', 'Status']}>{processes.map((p: any) => <tr key={p.id}><td><Link className="text-action hover:underline" href={`/processos/${p.id}`}>{procNumber(p)}</Link></td><td>{p.court ?? '—'}</td><td>{p.className ?? '—'}</td><td>{p.isPrimary ? 'Principal' : 'Associado'}</td><td>{label(p.status)}</td></tr>)}</Table>
      ))}
      {tab === 'atividades' && <LinkedWork ctx={{ caseId: c.id }} />}
      {tab === 'documentos' && <LinkedDocuments ctx={{ caseId: c.id }} />}
      {tab === 'honorarios' && <div className="space-y-6"><LinkedContracts ctx={{ caseId: c.id }} /><LinkedFinance ctx={{ caseId: c.id }} /></div>}
      {tab === 'atendimento' && (!attendances.length ? <Empty title="Sem atendimentos" /> : (
        <Table head={['Data', 'Modalidade', 'Valor', 'Resumo']}>{attendances.map((a: any) => <tr key={a.id}><td>{fmtDate(a.scheduledAt, true)}</td><td>{label(a.modality)}</td><td>{a.paid ? brl(a.amountCents) : 'Gratuito'}</td><td className="max-w-md whitespace-pre-wrap">{a.summary ?? '—'}</td></tr>)}</Table>
      ))}
      {tab === 'acesso' && <Card title="Pessoas com acesso explícito"><p className="mb-3 text-sm text-slate-600">Acesso atual: {label(c.visibility)}. O responsável e administradores sempre acessam. Concessões valem para casos privados ou de equipe.</p>
        <AccessEditor path={`/cases/${id}/access`} grants={grants} onSaved={r.reload} canEdit={c.responsibleId === me!.user.id || me!.role === 'admin'} /></Card>}
      {tab === 'portal' && <PortalUpdates caseId={c.id} />}
      {tab === 'ia' && <AiPanel caseId={c.id} movements={[]} onDraft={() => setTab('portal')} />}
      {tab === 'historico' && <Card><History rows={history} /></Card>}
      <ClosureModal type="case" id={id} open={closing} onClose={() => setClosing(false)} onDone={() => { setClosing(false); r.reload(); toast('Caso concluído'); }} />

      <Modal open={!!status} onClose={() => setStatus(null)} title="Alterar status"
        footer={<Button onClick={async () => {
          try { const x = await api(`/cases/${id}/status`, { body: { status: status.status, reason: status.reason || undefined, summary: status.summary || undefined } }); setStatus(null); r.reload(); toast(x.pendencies?.length ? `Atenção: ${x.pendencies.join('; ')}` : 'Status alterado', x.pendencies?.length ? 'erro' : 'ok'); }
          catch (e) { toast((e as Error).message, 'erro'); }
        }}>Confirmar</Button>}>
        {status && <div className="space-y-4">
          <Select label="Novo status" value={status.status} onChange={(e) => setStatus({ ...status, status: e.target.value })} options={(TRANSITIONS[c.status] ?? []).filter((s) => s !== 'concluido').map((s) => ({ value: s, label: label(s) }))} />
          <Textarea label="Motivo" required={['suspenso', 'concluido', 'arquivado'].includes(status.status)} value={status.reason} onChange={(e) => setStatus({ ...status, reason: e.target.value })} />
          {status.status === 'concluido' && <Textarea label="Resumo final" value={status.summary} onChange={(e) => setStatus({ ...status, summary: e.target.value })} />}
          <p className="text-xs text-slate-500">Arquivar não apaga documentos nem obrigações; a reabertura fica registrada.</p>
        </div>}
      </Modal>
      <Modal open={!!jud} onClose={() => setJud(null)} title="Judicializar caso" wide
        footer={<Button onClick={async () => {
          setErrors({});
          try { await api(`/cases/${id}/judicialize`, { body: { ...toProcessBody(jud), filedAt: jud.filedAt || undefined } }); setJud(null); r.reload(); toast('Processo vinculado ao caso'); }
          catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); }
        }}>Vincular processo</Button>}>
        {jud && <><ProcessFields f={jud} setF={setJud} errors={errors} teams={teams.data ?? []} /><div className="mt-4 max-w-xs"><Input label="Data de ajuizamento" type="date" value={jud.filedAt} onChange={(e) => setJud({ ...jud, filedAt: e.target.value })} /></div></>}
      </Modal>
      <Modal open={!!party} onClose={() => setParty(null)} title="Adicionar parte"
        footer={<Button disabled={!party?.contactId} onClick={async () => { try { await api(`/cases/${id}/parties`, { body: party }); setParty(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Adicionar</Button>}>
        {party && <div className="space-y-4">
          <ContactPicker label="Pessoa" value={party.contactId} onChange={(cid) => setParty({ ...party, contactId: cid })} />
          <Select label="Papel" value={party.role} onChange={(e) => setParty({ ...party, role: e.target.value })} options={['cliente', 'parte_contraria', 'testemunha', 'perito', 'representante', 'correspondente', 'terceiro'].map((v) => ({ value: v, label: label(v) }))} />
        </div>}
      </Modal>
    </>
  );
}
