'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label, procNumber } from '@/lib/api';

const ACC_TONE: Record<string, 'green' | 'atencao' | 'neutral'> = { ativo: 'green', convidado: 'atencao', suspenso: 'neutral' };

/** Seletor dos casos/processos do cliente que ele poderá ver no portal. */
function GrantPicker({ contactId, value, onChange }: { contactId: string; value: { entityType: string; entityId: string }[]; onChange: (v: { entityType: string; entityId: string }[]) => void }) {
  const cases = useApi(contactId ? `/cases?clientId=${contactId}&pageSize=100` : null);
  const procs = useApi(contactId ? `/processes?clientId=${contactId}&pageSize=100` : null);
  if (!contactId) return null;
  if (cases.loading || procs.loading) return <Loading />;
  const has = (t: string, id: string) => value.some((g) => g.entityType === t && g.entityId === id);
  const toggle = (t: string, id: string, on: boolean) => onChange(on ? [...value, { entityType: t, entityId: id }] : value.filter((g) => !(g.entityType === t && g.entityId === id)));
  const cs = cases.data?.rows ?? []; const ps = procs.data?.rows ?? [];
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">O que o cliente poderá ver</legend>
      {!cs.length && !ps.length && <p className="text-sm text-slate-500">Este contato não é cliente de nenhum caso ou processo.</p>}
      {cs.map((c: any) => <Checkbox key={c.id} label={`Caso #${c.number} ${c.title}`} checked={has('case', c.id)} onChange={(e) => toggle('case', c.id, e.target.checked)} />)}
      {ps.map((p: any) => <Checkbox key={p.id} label={`Processo ${procNumber(p)}`} checked={has('process', p.id)} onChange={(e) => toggle('process', p.id, e.target.checked)} />)}
      <p className="text-xs text-slate-500">Liberar um caso libera os processos dele. Documentos aparecem só se marcados como visíveis ao cliente.</p>
    </fieldset>
  );
}

function Accounts() {
  const { can } = useSession();
  const toast = useToast();
  const r = useApi('/client-portal/accounts');
  const [inv, setInv] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [st, setSt] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  return (
    <Card title="Contas de clientes" actions={can('portal', 'create') && <Button size="sm" onClick={() => setInv({ contactId: '', grants: [] })}>Convidar cliente</Button>}>
      {!r.data.length ? <Empty title="Nenhum cliente com acesso ao portal" /> : (
        <Table head={['Cliente', 'E-mail', 'Situação', 'Acessos liberados', 'Último acesso', '']}>{r.data.map((x: any) => (
          <tr key={x.id}>
            <td><Link className="text-action hover:underline" href={`/contatos/${x.contactId}`}>{x.contactName}</Link></td><td>{x.email}</td>
            <td><Badge tone={ACC_TONE[x.status]}>{label(x.status)}</Badge></td><td>{x.grants.length}</td><td>{fmtDate(x.lastLoginAt, true)}</td>
            <td className="space-x-2 whitespace-nowrap">{can('portal', 'edit') && <>
              <Button size="sm" variant="ghost" onClick={() => setEdit({ id: x.id, contactId: x.contactId, grants: x.grants.map((g: any) => ({ entityType: g.entityType, entityId: g.entityId })) })}>Acessos</Button>
              <Button size="sm" variant="ghost" onClick={() => setSt({ id: x.id, active: x.status === 'suspenso', reason: '' })}>{x.status === 'suspenso' ? 'Reativar' : 'Suspender'}</Button>
            </>}</td>
          </tr>
        ))}</Table>
      )}
      <Modal wide open={!!inv} onClose={() => setInv(null)} title="Convidar cliente para o portal" footer={<Button disabled={!inv?.grants.length} onClick={async () => {
        try { await api('/client-portal/accounts', { body: inv }); toast('Convite enviado por e-mail (válido por 7 dias)'); setInv(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Enviar convite</Button>}>
        {inv && <div className="space-y-4"><ContactPicker label="Cliente" required value={inv.contactId} onChange={(id) => setInv({ contactId: id, grants: [] })} /><GrantPicker contactId={inv.contactId} value={inv.grants} onChange={(g) => setInv({ ...inv, grants: g })} /></div>}
      </Modal>
      <Modal wide open={!!edit} onClose={() => setEdit(null)} title="Acessos liberados" footer={<Button onClick={async () => {
        try { await api(`/client-portal/accounts/${edit.id}/grants`, { method: 'PUT', body: { grants: edit.grants } }); toast('Acessos atualizados'); setEdit(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Salvar</Button>}>
        {edit && <GrantPicker contactId={edit.contactId} value={edit.grants} onChange={(g) => setEdit({ ...edit, grants: g })} />}
      </Modal>
      <Modal open={!!st} onClose={() => setSt(null)} title={st?.active ? 'Reativar acesso' : 'Suspender acesso'} footer={<Button onClick={async () => {
        try { await api(`/client-portal/accounts/${st.id}/status`, { body: { active: st.active, reason: st.reason } }); toast(st.active ? 'Acesso reativado' : 'Acesso suspenso; sessões encerradas'); setSt(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Confirmar</Button>}>
        <Textarea label="Motivo" required value={st?.reason ?? ''} onChange={(e) => setSt({ ...st, reason: e.target.value })} />
      </Modal>
    </Card>
  );
}

const REQ_TONE: Record<string, 'green' | 'atencao' | 'neutral' | 'blue'> = { aberto: 'atencao', enviado: 'blue', aceito: 'green', cancelado: 'neutral' };

function Requests() {
  const { can } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const r = useApi(`/client-portal/requests${status ? `?status=${status}` : ''}`);
  const [nw, setNw] = useState<any>(null);
  const [rev, setRev] = useState<any>(null);
  return (
    <Card title="Pedidos de documentos" actions={<div className="flex items-end gap-2">
      <Select label="Situação" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'Todas' }, ...['aberto', 'enviado', 'aceito', 'cancelado'].map((v) => ({ value: v, label: label(v) }))]} />
      {can('portal', 'create') && <Button size="sm" onClick={() => setNw({ contactId: '', title: '', description: '', dueDate: '', notify: true })}>Pedir documento</Button>}
    </div>}>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data.length ? <Empty title="Nenhum pedido" /> : (
        <Table head={['Cliente', 'Documento pedido', 'Prazo', 'Situação', '']}>{r.data.map((x: any) => (
          <tr key={x.id}>
            <td>{x.contactName}</td><td>{x.title}{x.reviewNote && <span className="block text-xs text-slate-500">{x.reviewNote}</span>}</td><td>{fmtDate(x.dueDate)}</td>
            <td><Badge tone={REQ_TONE[x.status]}>{label(x.status)}</Badge></td>
            <td className="space-x-2 whitespace-nowrap">
              {x.documentId && <Link className="text-sm text-action hover:underline" href={`/documentos/${x.documentId}`}>Ver arquivo</Link>}
              {can('portal', 'edit') && x.status === 'enviado' && <Button size="sm" variant="ghost" onClick={() => setRev({ id: x.id, decision: 'aceitar', note: '' })}>Revisar</Button>}
              {can('portal', 'edit') && x.status === 'aberto' && <Button size="sm" variant="ghost" onClick={() => setRev({ id: x.id, decision: 'cancelar', note: '' })}>Cancelar</Button>}
            </td>
          </tr>
        ))}</Table>
      )}
      <Modal open={!!nw} onClose={() => setNw(null)} title="Pedir documento ao cliente" footer={<Button onClick={async () => {
        try { await api('/client-portal/requests', { body: { ...nw, dueDate: nw.dueDate || null, description: nw.description || null } }); toast('Pedido criado'); setNw(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Criar pedido</Button>}>
        {nw && <div className="space-y-3">
          <ContactPicker label="Cliente" required value={nw.contactId} onChange={(id) => setNw({ ...nw, contactId: id })} />
          <Input label="Documento" required value={nw.title} onChange={(e) => setNw({ ...nw, title: e.target.value })} />
          <Textarea label="Instruções" value={nw.description} onChange={(e) => setNw({ ...nw, description: e.target.value })} />
          <Input label="Prazo" type="date" value={nw.dueDate} onChange={(e) => setNw({ ...nw, dueDate: e.target.value })} />
          <Checkbox label="Avisar o cliente por e-mail" checked={nw.notify} onChange={(e) => setNw({ ...nw, notify: e.target.checked })} />
        </div>}
      </Modal>
      <Modal open={!!rev} onClose={() => setRev(null)} title="Revisar envio" footer={<Button onClick={async () => {
        try { await api(`/client-portal/requests/${rev.id}/review`, { body: { decision: rev.decision, note: rev.note || null } }); toast('Pedido atualizado'); setRev(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Confirmar</Button>}>
        {rev && <div className="space-y-3">
          <Select label="Decisão" value={rev.decision} onChange={(e) => setRev({ ...rev, decision: e.target.value })} options={[{ value: 'aceitar', label: 'Aceitar (vira documento da ficha)' }, { value: 'recusar', label: 'Recusar e pedir de novo' }, { value: 'cancelar', label: 'Cancelar pedido' }]} />
          <Textarea label="Observação para o cliente" required={rev.decision !== 'aceitar'} value={rev.note} onChange={(e) => setRev({ ...rev, note: e.target.value })} />
        </div>}
      </Modal>
    </Card>
  );
}

function Messages() {
  const { can } = useSession();
  const toast = useToast();
  const [contactId, setContactId] = useState('');
  const t = useApi(contactId ? `/client-portal/messages/${contactId}` : null);
  const tpls = useApi('/client-portal/templates');
  const [m, setM] = useState({ channel: 'portal', subject: '', body: '', templateId: '' });
  const ch = t.data?.channels;
  return (
    <Card title="Mensagens com o cliente">
      <div className="max-w-md"><ContactPicker label="Cliente" value={contactId} onChange={(id) => setContactId(id)} /></div>
      {contactId && (t.loading || (!t.data && !t.error) ? <Loading /> : t.error ? <ErrorBox error={t.error} /> : (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-slate-500">Portal: {ch.portal ? 'disponível' : 'cliente sem conta ativa'} · E-mail: {ch.email ? 'disponível' : 'indisponível (sem e-mail, sem base legal registrada ou cliente pediu para não receber)'}</p>
          {!t.data.rows.length ? <Empty title="Nenhuma mensagem" /> : (
            <ol className="max-h-[28rem] space-y-2 overflow-auto">{t.data.rows.map((x: any) => (
              <li key={x.id} className={`max-w-[85%] rounded-xl p-3 text-sm ${x.direction === 'saida' ? 'ml-auto bg-blue-50' : 'bg-slate-100'}`}>
                <p className="text-xs text-slate-500">{x.direction === 'saida' ? 'Escritório' : t.data.contact.name} · {label(x.channel)} · {fmtDate(x.createdAt, true)} · {label(x.status)}{x.readAt ? ' · lida' : ''}</p>
                {x.subject && <p className="font-medium">{x.subject}</p>}<p className="whitespace-pre-line">{x.body}</p>
              </li>
            ))}</ol>
          )}
          {can('portal', 'create') && (ch.portal || ch.email) && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Canal" value={m.channel} onChange={(e) => setM({ ...m, channel: e.target.value })} options={[...(ch.portal ? [{ value: 'portal', label: 'Portal' }] : []), ...(ch.email ? [{ value: 'email', label: 'E-mail' }] : [])]} />
                <Select label="Modelo" value={m.templateId} onChange={(e) => setM({ ...m, templateId: e.target.value })} options={[{ value: '', label: 'Texto livre' }, ...(tpls.data ?? []).filter((x: any) => x.active && x.channel === m.channel).map((x: any) => ({ value: x.id, label: x.name }))]} />
              </div>
              {!m.templateId && <><Input label="Assunto" value={m.subject} onChange={(e) => setM({ ...m, subject: e.target.value })} /><Textarea label="Mensagem" rows={4} value={m.body} onChange={(e) => setM({ ...m, body: e.target.value })} /></>}
              <div className="flex justify-end"><Button onClick={async () => {
                try { await api('/client-portal/messages', { body: { contactId, channel: m.channel, subject: m.subject || null, body: m.templateId ? null : m.body, templateId: m.templateId || null } }); setM({ ...m, subject: '', body: '' }); t.reload(); toast('Mensagem enviada'); } catch (e) { toast((e as Error).message, 'erro'); }
              }}>Enviar</Button></div>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

function Templates() {
  const { can } = useSession();
  const toast = useToast();
  const r = useApi('/client-portal/templates');
  const [ed, setEd] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <Card title="Modelos de mensagem" actions={can('portal', 'approve') && <Button size="sm" onClick={() => setEd({ name: '', channel: 'portal', subject: '', body: '', active: true })}>Novo modelo</Button>}>
      <p className="mb-3 text-xs text-slate-500">Variáveis: {'{cliente.nome}'}, {'{escritorio.nome}'}, {'{processo.numero}'}, {'{advogado.nome}'}. Só quem aprova publicações edita modelos.</p>
      {!r.data.length ? <Empty title="Nenhum modelo" /> : (
        <Table head={['Nome', 'Canal', 'Ativo', '']}>{r.data.map((x: any) => (
          <tr key={x.id}><td>{x.name}</td><td>{label(x.channel)}</td><td>{x.active ? 'Sim' : 'Não'}</td><td>{can('portal', 'approve') && <Button size="sm" variant="ghost" onClick={() => setEd({ ...x, subject: x.subject ?? '' })}>Editar</Button>}</td></tr>
        ))}</Table>
      )}
      <Modal wide open={!!ed} onClose={() => setEd(null)} title={ed?.id ? 'Editar modelo' : 'Novo modelo'} footer={<Button onClick={async () => {
        const body = { name: ed.name, channel: ed.channel, subject: ed.subject || null, body: ed.body, active: ed.active };
        try { await api(ed.id ? `/client-portal/templates/${ed.id}` : '/client-portal/templates', { method: ed.id ? 'PUT' : 'POST', body }); toast('Modelo salvo'); setEd(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Salvar</Button>}>
        {ed && <div className="space-y-3">
          <Input label="Nome" required value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />
          <Select label="Canal" value={ed.channel} onChange={(e) => setEd({ ...ed, channel: e.target.value })} options={[{ value: 'portal', label: 'Portal' }, { value: 'email', label: 'E-mail' }]} />
          <Input label="Assunto" value={ed.subject} onChange={(e) => setEd({ ...ed, subject: e.target.value })} />
          <Textarea label="Texto" rows={6} required value={ed.body} onChange={(e) => setEd({ ...ed, body: e.target.value })} />
          <Checkbox label="Ativo" checked={ed.active} onChange={(e) => setEd({ ...ed, active: e.target.checked })} />
        </div>}
      </Modal>
    </Card>
  );
}

// 16.01–16.05 Gestão do portal do cliente pela equipe.
export default function ClientPortalAdmin() {
  const [tab, setTab] = useState('contas');
  return (
    <>
      <PageHeader title="Portal do cliente" subtitle="Acessos dos clientes, documentos pedidos, mensagens e modelos. Andamentos e links de acompanhamento ficam na aba Portal de cada processo ou caso." />
      <Tabs tabs={[{ key: 'contas', label: 'Contas' }, { key: 'pedidos', label: 'Pedidos de documentos' }, { key: 'mensagens', label: 'Mensagens' }, { key: 'modelos', label: 'Modelos' }]} value={tab} onChange={setTab} />
      {tab === 'contas' && <Accounts />}
      {tab === 'pedidos' && <Requests />}
      {tab === 'mensagens' && <Messages />}
      {tab === 'modelos' && <Templates />}
    </>
  );
}
