'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Attachments } from '@/components/attachments';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, ErrorBox, KV, Loading, Modal, PageHeader, Select, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label } from '@/lib/api';

const NEXT: Record<string, { to: string; label: string }[]> = {
  a_fazer: [{ to: 'em_andamento', label: 'Iniciar' }, { to: 'concluida', label: 'Concluir' }],
  em_andamento: [{ to: 'em_revisao', label: 'Enviar para revisão' }, { to: 'concluida', label: 'Concluir' }, { to: 'a_fazer', label: 'Voltar para "a fazer"' }],
  em_revisao: [{ to: 'em_andamento', label: 'Retomar' }],
  concluida: [{ to: 'em_andamento', label: 'Reabrir' }],
  cancelada: [{ to: 'a_fazer', label: 'Reabrir' }],
};

export default function TaskDetail() {
  const { id } = useParams<{ id: string }>();
  const { me, can } = useSession();
  const toast = useToast();
  const { name, options } = useMembers();
  const r = useApi(`/tasks/${id}`);
  const [comment, setComment] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [item, setItem] = useState({ text: '', critical: false });
  const [modal, setModal] = useState<null | { kind: 'move' | 'review' | 'reassign' | 'cancel'; to?: string; decision?: string }>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const t = r.data;
  const edit = can('tarefas', 'edit');
  const open = !['concluida', 'cancelada'].includes(t.status);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); setModal(null); await r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const move = (to: string, note?: string | null) => run(() => api(`/tasks/${id}/move`, { body: { to, note: note ?? null } }), 'Status atualizado');
  const isApprover = t.approverId === me!.user.id || (!t.approverId && can('tarefas', 'approve'));

  return (
    <>
      <PageHeader back={{ href: '/tarefas', label: 'Tarefas' }} title={t.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone="blue">{label(t.status)}</Badge><Badge tone={t.priority === 'urgente' ? 'critico' : t.priority === 'alta' ? 'urgente' : 'neutral'}>{label(t.priority)}</Badge>
          {t.overdue && <Badge tone="critico">Atrasada</Badge>}{t.requiresApproval && <Badge tone="atencao">Exige aprovação{t.approvalStatus ? ` — ${t.approvalStatus}` : ''}</Badge>}</span>}
        actions={<>
          {t.assigneeId === me!.user.id && !t.accepted && open && <Button variant="secondary" onClick={() => run(() => api(`/tasks/${id}/accept`, { method: 'POST' }), 'Tarefa aceita')}>Aceitar tarefa</Button>}
          {edit && (NEXT[t.status] ?? []).filter((x) => x.to !== 'em_revisao' || t.requiresApproval).map((x) => (
            <Button key={x.to} variant={x.to === 'concluida' ? 'primary' : 'secondary'} onClick={() => (!open ? setModal({ kind: 'move', to: x.to }) : move(x.to))}>{x.label}</Button>
          ))}
          {t.status === 'em_revisao' && isApprover && <>
            <Button onClick={() => run(() => api(`/tasks/${id}/review`, { body: { decision: 'aprovar' } }), 'Aprovada')}>Aprovar</Button>
            <Button variant="secondary" onClick={() => setModal({ kind: 'review', decision: 'devolver' })}>Devolver</Button>
          </>}
          {edit && open && <Button variant="ghost" onClick={() => setModal({ kind: 'cancel' })}>Cancelar tarefa</Button>}
        </>} />
      {t.blockedReason && <p role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Bloqueada: {t.blockedReason}</p>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {t.description && <Card title="Descrição"><p className="whitespace-pre-wrap text-sm">{t.description}</p></Card>}
          <Card title={`Checklist${t.progress.total ? ` — ${t.progress.done}/${t.progress.total}` : ''}`}>
            {t.progress.criticalPending > 0 && <p className="mb-2 text-xs text-critical">{t.progress.criticalPending} item(ns) crítico(s) pendente(s): a tarefa não pode ser concluída antes.</p>}
            <ul className="space-y-2">
              {t.checklist.map((c: any) => (
                <li key={c.id} className="flex items-start justify-between gap-2">
                  <Checkbox disabled={!edit || !open} checked={c.done} onChange={(e) => run(() => api(`/tasks/${id}/checklist/${c.id}`, { method: 'PATCH', body: { done: e.target.checked } }), e.target.checked ? 'Item concluído' : 'Item reaberto')}
                    label={<>{c.text}{c.critical && <span className="ml-2"><Badge tone="critico">Crítico</Badge></span>}{c.done && c.doneById && <span className="ml-2 text-xs text-slate-500">por {name(c.doneById)}</span>}</>} />
                  {edit && open && !c.critical && <button className="text-xs text-slate-500 hover:text-critical" aria-label={`Remover ${c.text}`} onClick={() => run(() => api(`/tasks/${id}/checklist/${c.id}`, { method: 'DELETE' }), 'Item removido')}>remover</button>}
                </li>
              ))}
              {!t.checklist.length && <li className="text-sm text-slate-500">Sem itens.</li>}
            </ul>
            {edit && open && (
              <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (item.text.trim()) run(() => api(`/tasks/${id}/checklist`, { body: item }).then(() => setItem({ text: '', critical: false })), 'Item adicionado'); }}>
                <label className="flex-1 text-sm"><span className="sr-only">Novo item</span><input value={item.text} onChange={(e) => setItem({ ...item, text: e.target.value })} placeholder="Novo item" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:bg-slate-900" /></label>
                <Checkbox label="Crítico" checked={item.critical} onChange={(e) => setItem({ ...item, critical: e.target.checked })} />
                <Button size="sm" type="submit">Adicionar</Button>
              </form>
            )}
          </Card>
          <Card title={`Comentários (${t.comments.length})`}>
            <ul className="space-y-3">
              {t.comments.map((c: any) => <li key={c.id} className="text-sm"><p><span className="font-medium">{name(c.authorId)}</span> <span className="text-xs text-slate-500">{fmtDate(c.createdAt, true)}</span></p><p className="whitespace-pre-wrap">{c.body}</p>
                {c.mentions.length > 0 && <p className="text-xs text-slate-500">Mencionou: {c.mentions.map(name).join(', ')}</p>}</li>)}
            </ul>
            <div className="mt-4 space-y-2">
              <Textarea label="Novo comentário" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
              <fieldset><legend className="text-sm font-medium">Notificar</legend>
                <div className="mt-1 flex flex-wrap gap-3">{options.filter((o) => o.value !== me!.user.id).map((o) => <Checkbox key={o.value} label={o.label} checked={mentions.includes(o.value)} onChange={(e) => setMentions(e.target.checked ? [...mentions, o.value] : mentions.filter((m) => m !== o.value))} />)}</div>
                <p className="mt-1 text-xs text-slate-500">Só podem ser mencionadas pessoas com acesso ao processo/caso desta tarefa.</p>
              </fieldset>
              <Button size="sm" disabled={!comment.trim()} onClick={() => run(() => api(`/tasks/${id}/comments`, { body: { body: comment.trim(), mentions } }).then(() => { setComment(''); setMentions([]); }), 'Comentário publicado')}>Comentar</Button>
            </div>
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Dados" actions={edit && open && <button className="text-sm text-action hover:underline" onClick={() => setModal({ kind: 'reassign' })}>Reatribuir</button>}>
            <KV items={[['Responsável', `${name(t.assigneeId)}${t.accepted ? '' : ' (não aceita)'}`], ['Criada por', name(t.createdById)], ['Vencimento', t.dueAt ? fmtDate(t.dueAt, true) : '—'], ['Início', t.startAt ? fmtDate(t.startAt, true) : '—'],
              ['Aprovador', t.requiresApproval ? (t.approverId ? name(t.approverId) : 'Quem tiver permissão') : '—'], ['Esforço previsto', t.effortMinutes != null ? `${t.effortMinutes} min` : '—'],
              ['Participantes', t.participantIds.length ? t.participantIds.map(name).join(', ') : '—'], ['Conclusão', t.completedAt ? `${fmtDate(t.completedAt, true)}${t.completionNote ? ` — ${t.completionNote}` : ''}` : '—']]} />
            <div className="mt-3 space-y-1 text-sm">
              {t.processId && <p><Link className="text-action hover:underline" href={`/processos/${t.processId}`}>Abrir processo</Link></p>}
              {t.caseId && <p><Link className="text-action hover:underline" href={`/casos/${t.caseId}`}>Abrir caso</Link></p>}
              {t.publicationId && <p><Link className="text-action hover:underline" href={`/publicacoes/${t.publicationId}`}>Publicação de origem</Link></p>}
              {t.deadlineId && <p><Link className="text-action hover:underline" href={`/prazos/${t.deadlineId}`}>Prazo vinculado</Link></p>}
            </div>
          </Card>
          {t.dependencies.length > 0 && <Card title="Depende de"><ul className="text-sm">{t.dependencies.map((d: any) => <li key={d.id}><Link className="text-action hover:underline" href={`/tarefas/${d.id}`}>{d.title}</Link> · {label(d.status)}</li>)}</ul></Card>}
          <Card title="Anexos"><Attachments type="task" id={id} canUpload={edit && open} /></Card>
          <Card title="Histórico">
            <ol className="space-y-1 text-sm">{t.history.map((h: any, i: number) => <li key={i}>{h.action.replace('task.', '')} <span className="text-xs text-slate-500">{fmtDate(h.createdAt, true)} · {name(h.actorId)}</span></li>)}</ol>
          </Card>
        </div>
      </div>

      <NoteModal open={!!modal && modal.kind !== 'reassign'} title={modal?.kind === 'review' ? 'Devolver para ajustes' : modal?.kind === 'cancel' ? 'Cancelar tarefa' : 'Reabrir tarefa'} required onClose={() => setModal(null)}
        onSave={(note) => modal?.kind === 'review' ? run(() => api(`/tasks/${id}/review`, { body: { decision: 'devolver', note } }), 'Devolvida') : move(modal?.kind === 'cancel' ? 'cancelada' : modal!.to!, note)} />
      <ReassignModal open={modal?.kind === 'reassign'} options={options.filter((o) => o.value !== t.assigneeId)} onClose={() => setModal(null)} onSave={(b) => run(() => api(`/tasks/${id}/reassign`, { body: b }), 'Tarefa reatribuída')} />
    </>
  );
}

function NoteModal({ open, title, required, onClose, onSave }: { open: boolean; title: string; required?: boolean; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button><Button disabled={required && note.trim().length < 3} onClick={() => { onSave(note.trim()); setNote(''); }}>Confirmar</Button></>}>
      <Textarea label="Motivo" required={required} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  );
}

function ReassignModal({ open, options, onClose, onSave }: { open: boolean; options: { value: string; label: string }[]; onClose: () => void; onSave: (b: { assigneeId: string; reason: string | null }) => void }) {
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Reatribuir tarefa" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={!to} onClick={() => onSave({ assigneeId: to, reason: reason.trim() || null })}>Reatribuir</Button></>}>
      <div className="space-y-3">
        <Select label="Novo responsável" value={to} placeholder="Escolha" options={options} onChange={(e) => setTo(e.target.value)} />
        <Textarea label="Motivo" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-slate-500">A reatribuição fica registrada na auditoria e o novo responsável é notificado.</p>
      </div>
    </Modal>
  );
}
