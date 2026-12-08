'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { NewTaskModal, PRIORITIES } from '@/components/task-form';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label, todayIso } from '@/lib/api';

const COLS = ['a_fazer', 'em_andamento', 'em_revisao', 'concluida'];
const PRIO_TONE: Record<string, 'critico' | 'urgente' | 'neutral' | 'blue'> = { urgente: 'critico', alta: 'urgente', normal: 'neutral', baixa: 'blue' };

function Tasks() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const view = sp.get('view') ?? 'minhas';
  const setView = (v: string) => router.replace(`/tarefas?view=${v}`);
  const prefill = Object.fromEntries(['title', 'processId', 'publicationId', 'deadlineId', 'eventId', 'caseId'].map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v));
  return (
    <>
      <PageHeader title="Tarefas" subtitle="Responsável, prazo e checklist em cada tarefa. Itens críticos impedem a conclusão."
        actions={can('tarefas', 'create') && <Button onClick={() => router.push(`/tarefas?view=${view}&nova=1`)}>Nova tarefa</Button>} />
      <Tabs value={view} onChange={setView} tabs={[{ key: 'minhas', label: 'Minhas' }, { key: 'kanban', label: 'Kanban' }, { key: 'lista', label: 'Todas' }, { key: 'atrasadas', label: 'Atrasadas' },
        { key: 'carga', label: 'Carga de trabalho' }, { key: 'fluxos', label: 'Modelos de fluxo' }, { key: 'recorrentes', label: 'Recorrentes' }]} />
      {view === 'kanban' ? <Kanban /> : view === 'carga' ? <Workload /> : view === 'fluxos' ? <Workflows /> : view === 'recorrentes' ? <Recurrences /> : <List view={view} />}
      <NewTaskModal open={sp.get('nova') === '1'} prefill={prefill} onClose={() => router.replace(`/tarefas?view=${view}`)} onDone={(id) => router.push(`/tarefas/${id}`)} />
    </>
  );
}

function List({ view }: { view: string }) {
  const { name, options } = useMembers();
  const [f, setF] = useState({ priority: '', assigneeId: '', status: '' });
  const qs = new URLSearchParams({ pageSize: '200', ...(view === 'minhas' ? { mine: 'true', open: 'true' } : {}), ...(view === 'atrasadas' ? { overdue: 'true' } : {}), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
  if (!f.status && view === 'lista') qs.set('open', 'true');
  const r = useApi(`/tasks?${qs}`);
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Select label="Prioridade" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} placeholder="Todas" options={PRIORITIES.map((p) => ({ value: p, label: label(p) }))} />
        {view !== 'minhas' && <Select label="Responsável" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })} placeholder="Todos" options={options} />}
        <Select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} placeholder="Abertas" options={[...COLS, 'cancelada'].map((s) => ({ value: s, label: label(s) }))} />
      </div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhuma tarefa neste filtro" /> : (
        <Table caption="Tarefas" head={['Tarefa', 'Prioridade', 'Responsável', 'Vencimento', 'Checklist', 'Status']}>
          {r.data.rows.map((t: any) => (
            <tr key={t.id}>
              <td><Link className="font-medium text-action hover:underline" href={`/tarefas/${t.id}`}>{t.title}</Link>
                {t.blockedReason && <span className="block text-xs text-amber-800">Bloqueada: {t.blockedReason}</span>}</td>
              <td><Badge tone={PRIO_TONE[t.priority]}>{label(t.priority)}</Badge></td>
              <td>{name(t.assigneeId)}{!t.accepted && <span className="block text-xs text-slate-500">não aceita</span>}</td>
              <td className={clsx('whitespace-nowrap', t.overdue && 'font-semibold text-critical')}>{t.dueAt ? fmtDate(t.dueAt, true) : '—'}{t.overdue && <span className="block text-xs">Atrasada</span>}</td>
              <td className="text-xs">{t.progress.total ? `${t.progress.done}/${t.progress.total}` : '—'}{t.progress.criticalPending > 0 && <span className="block text-critical">{t.progress.criticalPending} crítico(s) pendente(s)</span>}</td>
              <td>{label(t.status)}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Kanban() {
  const toast = useToast();
  const { name, options } = useMembers();
  const [assignee, setAssignee] = useState('');
  const r = useApi(`/tasks?pageSize=500&${assignee ? `assigneeId=${assignee}` : ''}`);
  const [drag, setDrag] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; to: string } | null>(null);
  const move = async (id: string, to: string, note?: string) => {
    try { await api(`/tasks/${id}/move`, { body: { to, note: note ?? null } }); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const tryMove = (t: any, to: string) => {
    if (t.status === to) return;
    if (t.status === 'concluida' || t.status === 'cancelada') setPending({ id: t.id, to }); else move(t.id, to);
  };
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const recent = (t: any) => t.status !== 'concluida' || (t.completedAt && Date.now() - new Date(t.completedAt).getTime() < 14 * 86_400_000);
  return (
    <>
      <div className="mb-4 max-w-xs"><Select label="Responsável" value={assignee} onChange={(e) => setAssignee(e.target.value)} placeholder="Todos" options={options} /></div>
      <p className="mb-3 text-xs text-slate-500">Arraste os cartões entre colunas ou use o seletor em cada cartão. Concluídas dos últimos 14 dias.</p>
      <div className="grid gap-4 lg:grid-cols-4">
        {COLS.map((c) => (
          <section key={c} aria-label={label(c)} onDragOver={(e) => e.preventDefault()} onDrop={() => { const t = r.data.rows.find((x: any) => x.id === drag); if (t) tryMove(t, c); setDrag(null); }}
            className="min-h-40 rounded-xl bg-slate-100 p-3 dark:bg-slate-800">
            <h2 className="mb-2 text-sm font-semibold">{label(c)} <span className="text-slate-500">({r.data.rows.filter((t: any) => t.status === c && recent(t)).length})</span></h2>
            <ul className="space-y-2">
              {r.data.rows.filter((t: any) => t.status === c && recent(t)).map((t: any) => (
                <li key={t.id} draggable onDragStart={() => setDrag(t.id)} className="rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900">
                  <Link href={`/tarefas/${t.id}`} className="font-medium hover:underline">{t.title}</Link>
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-slate-600">
                    <Badge tone={PRIO_TONE[t.priority]}>{label(t.priority)}</Badge><span>{name(t.assigneeId)}</span>
                    {t.dueAt && <span className={t.overdue ? 'font-semibold text-critical' : ''}>· {fmtDate(t.dueAt, true)}{t.overdue ? ' (atrasada)' : ''}</span>}
                  </div>
                  {t.progress.total > 0 && <p className="mt-1 text-xs">Checklist {t.progress.done}/{t.progress.total}</p>}
                  {t.blockedReason && <p className="mt-1 text-xs text-amber-800">{t.blockedReason}</p>}
                  <label className="mt-2 block text-xs"><span className="sr-only">Mover {t.title} para</span>
                    <select value={t.status} onChange={(e) => tryMove(t, e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-1 py-0.5 text-xs dark:bg-slate-900">
                      {[...COLS, 'cancelada'].map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <ReopenModal open={!!pending} onClose={() => setPending(null)} onSave={(note) => { if (pending) move(pending.id, pending.to, note); setPending(null); }} />
    </>
  );
}

function ReopenModal({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Reabrir tarefa" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={note.trim().length < 3} onClick={() => onSave(note.trim())}>Reabrir</Button></>}>
      <Textarea label="Motivo da reabertura" required rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  );
}

function Workload() {
  const r = useApi('/tasks/workload');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <p className="mb-3 rounded bg-slate-50 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">{r.data.note}</p>
      <Table caption="Carga de trabalho" head={['Pessoa', 'Abertas', 'Urgentes/altas', 'Atrasadas', 'Próx. 7 dias', 'Bloqueadas', 'Em revisão', 'Esforço previsto']}>
        {r.data.rows.map((x: any) => (
          <tr key={x.userId}><td className="font-medium">{x.name}</td><td>{x.open}</td><td>{x.byPriority.urgente + x.byPriority.alta}</td><td className={x.overdue ? 'font-semibold text-critical' : ''}>{x.overdue}</td>
            <td>{x.dueNext7}</td><td>{x.blocked}</td><td>{x.inReview}</td><td className="text-xs">{Math.round(x.effortMinutes / 60)} h{x.withoutEffort ? ` (+${x.withoutEffort} sem estimativa)` : ''}</td></tr>
        ))}
      </Table>
    </>
  );
}

function Workflows() {
  const { can } = useSession();
  const r = useApi('/workflows');
  const runs = useApi('/workflows/runs');
  const [edit, setEdit] = useState<any>(null);
  const [start, setStart] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <div className="space-y-6">
      <div className="flex justify-between gap-3">
        <p className="text-sm text-slate-600">Modelos de fluxo geram tarefas encadeadas. Editar um modelo cria nova versão; execuções em andamento continuam na versão com que começaram.</p>
        {can('tarefas', 'approve') && <Button variant="secondary" onClick={() => setEdit({ name: '', description: '', steps: [] })}>Novo modelo</Button>}
      </div>
      {!r.data.length ? <Empty title="Nenhum modelo de fluxo">Exemplo: contestação — ler inicial, reunir documentos com o cliente, minutar, revisar, protocolar.</Empty> : (
        <div className="grid gap-4 md:grid-cols-2">
          {r.data.map((w: any) => (
            <Card key={w.key} title={<>{w.name} <Badge>v{w.version}</Badge></>} actions={<div className="flex gap-2">
              {can('tarefas', 'create') && <Button size="sm" onClick={() => setStart(w)}>Iniciar</Button>}
              {can('tarefas', 'approve') && <Button size="sm" variant="secondary" onClick={() => setEdit(w)}>Nova versão</Button>}</div>}>
              {w.description && <p className="mb-2 text-sm text-slate-600">{w.description}</p>}
              <ol className="list-decimal space-y-1 pl-5 text-sm">{w.steps.map((s: any) => <li key={s.key}>{s.title} <span className="text-xs text-slate-500">· {s.role} · +{s.offsetDays} d.u.{s.dependsOn.length ? ` · após ${s.dependsOn.join(', ')}` : ''}{s.requiresApproval ? ' · com aprovação' : ''}</span></li>)}</ol>
              <p className="mt-2 text-xs text-slate-500">{w.versions.map((v: any) => `v${v.version}: ${v.runs} execução(ões)`).join(' · ')}</p>
            </Card>
          ))}
        </div>
      )}
      <Card title="Execuções recentes">
        {runs.loading ? <Loading /> : runs.error ? <ErrorBox error={runs.error} /> : !runs.data.length ? <p className="text-sm text-slate-500">Nenhuma execução.</p> : (
          <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">{runs.data.map((x: any) => (
            <li key={x.id} className="flex justify-between py-2"><span>{x.template?.name ?? 'Fluxo'} (v{x.template?.version ?? '?'})</span><span className="text-xs text-slate-500">{fmtDate(x.createdAt, true)} · {Object.entries(x.tasks).map(([k, n]) => `${label(k)}: ${n}`).join(' · ')}</span></li>
          ))}</ul>
        )}
      </Card>
      {edit && <WorkflowEditor initial={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); r.reload(); }} />}
      {start && <StartWorkflow w={start} onClose={() => setStart(null)} onDone={() => { setStart(null); runs.reload(); }} />}
    </div>
  );
}

function WorkflowEditor({ initial, onClose, onDone }: { initial: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const toText = (steps: any[]) => steps.map((s) => [s.key, s.title, s.role, s.offsetDays, (s.dependsOn ?? []).join(','), s.requiresApproval ? 'aprovacao' : ''].join(';')).join('\n');
  const [v, setV] = useState({ name: initial.name, description: initial.description ?? '', steps: toText(initial.steps) });
  const submit = async () => {
    try {
      const steps = v.steps.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const [key, title, role, offset, deps, appr] = l.split(';').map((x) => x?.trim() ?? '');
        return { key, title, role, offsetDays: Number(offset || 0), dependsOn: deps ? deps.split(',').map((d) => d.trim()).filter(Boolean) : [], requiresApproval: appr === 'aprovacao' };
      });
      await api('/workflows', { body: { key: initial.key ?? null, name: v.name, description: v.description || null, steps } });
      toast(initial.key ? 'Nova versão salva' : 'Modelo criado'); onDone();
    } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open onClose={onClose} title={initial.key ? `Nova versão de "${initial.name}"` : 'Novo modelo de fluxo'} wide footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit}>Salvar</Button></>}>
      <div className="space-y-3">
        <Input label="Nome" required value={v.name} disabled={!!initial.key} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <Textarea label="Descrição" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        <Textarea label="Etapas — uma por linha: chave;título;papel;dias úteis após o início;depende de (chaves separadas por vírgula);aprovacao" rows={8} value={v.steps} onChange={(e) => setV({ ...v, steps: e.target.value })}
          placeholder={'ler;Ler a inicial;advogado;0;;\ndocs;Pedir documentos ao cliente;auxiliar;1;ler;\nminuta;Minutar contestação;advogado;5;ler,docs;aprovacao'}
          hint="A chave usa letras minúsculas, números ou _. O papel é um rótulo livre; ao iniciar o fluxo você escolhe a pessoa de cada papel." />
      </div>
    </Modal>
  );
}

function StartWorkflow({ w, onClose, onDone }: { w: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { options } = useMembers();
  const roles = [...new Set<string>(w.steps.flatMap((s: any) => [s.role, ...(s.approverRole ? [s.approverRole] : [])]))];
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [baseDate, setBaseDate] = useState(todayIso());
  const submit = async () => {
    try { const x = await api(`/workflows/${w.id}/start`, { body: { assignments: assign, baseDate } }); toast(x?.tasks?.length ? `Fluxo iniciado: ${x.tasks.length} tarefa(s) criadas` : 'Fluxo iniciado'); onDone(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open onClose={onClose} title={`Iniciar "${w.name}" (v${w.version})`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={roles.some((r) => !assign[r])} onClick={submit}>Iniciar fluxo</Button></>}>
      <div className="space-y-3">
        <Input label="Data base" type="date" value={baseDate} onChange={(e) => setBaseDate(e.target.value)} />
        {roles.map((r) => <Select key={r} label={`Pessoa para o papel "${r}"`} required value={assign[r] ?? ''} placeholder="Escolha" options={options} onChange={(e) => setAssign({ ...assign, [r]: e.target.value })} />)}
        <p className="text-xs text-slate-500">Tarefas com dependências ficam bloqueadas até as anteriores serem concluídas.</p>
      </div>
    </Modal>
  );
}

function Recurrences() {
  const { can } = useSession();
  const toast = useToast();
  const { name, options, members } = useMembers();
  const r = useApi('/tasks/recurrences');
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ title: '', assigneeId: '', freq: 'semanal', interval: '1', weekday: '1', monthDay: '1', startDate: todayIso(), dueTime: '18:00', businessDaysOnly: true });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submit = async () => {
    try {
      await api('/tasks/recurrences', { body: { title: v.title, assigneeId: v.assigneeId || members[0]?.userId, freq: v.freq, interval: Number(v.interval), weekday: v.freq === 'semanal' ? Number(v.weekday) : null, monthDay: v.freq === 'mensal' ? Number(v.monthDay) : null, startDate: v.startDate, dueTime: v.dueTime, businessDaysOnly: v.businessDaysOnly } });
      toast('Recorrência criada'); setOpen(false); r.reload();
    } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const WD = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <div className="mb-4 flex justify-between gap-3"><p className="text-sm text-slate-600">Tarefas recorrentes são geradas com 7 dias de antecedência, uma por ciclo (sem duplicar).</p>
        {can('tarefas', 'create') && <Button variant="secondary" onClick={() => setOpen(true)}>Nova recorrência</Button>}</div>
      {!r.data.length ? <Empty title="Nenhuma recorrência" /> : (
        <Table caption="Recorrências" head={['Título', 'Responsável', 'Frequência', 'Geradas', 'Status', '']}>
          {r.data.map((x: any) => (
            <tr key={x.id}><td>{x.title}</td><td>{name(x.assigneeId)}</td>
              <td className="text-xs">{({ diaria: 'Diária', semanal: 'Semanal', mensal: 'Mensal' } as Record<string, string>)[x.freq]} a cada {x.interval}{x.weekday != null ? ` · ${WD[x.weekday]}` : ''}{x.monthDay ? ` · dia ${x.monthDay}` : ''} · {x.dueTime}</td>
              <td>{x.generatedCount}</td><td>{x.active ? 'Ativa' : 'Pausada'}</td>
              <td>{can('tarefas', 'edit') && <Button size="sm" variant="ghost" onClick={() => api(`/tasks/recurrences/${x.id}/active`, { body: { active: !x.active } }).then(r.reload).catch((e) => toast(e.message, 'erro'))}>{x.active ? 'Pausar' : 'Reativar'}</Button>}</td></tr>
          ))}
        </Table>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Nova recorrência" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={submit}>Criar</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Input label="Título" required value={v.title} onChange={set('title')} /></div>
          <Select label="Responsável" value={v.assigneeId} onChange={set('assigneeId')} placeholder="Escolha" options={options} />
          <Select label="Frequência" value={v.freq} onChange={set('freq')} options={[{ value: 'diaria', label: 'Diária' }, { value: 'semanal', label: 'Semanal' }, { value: 'mensal', label: 'Mensal' }]} />
          <Input label="A cada" type="number" min={1} max={12} value={v.interval} onChange={set('interval')} />
          {v.freq === 'semanal' && <Select label="Dia da semana" value={v.weekday} onChange={set('weekday')} options={WD.map((d, i) => ({ value: String(i), label: d }))} />}
          {v.freq === 'mensal' && <Input label="Dia do mês" type="number" min={1} max={31} value={v.monthDay} onChange={set('monthDay')} />}
          <Input label="Início" type="date" value={v.startDate} onChange={set('startDate')} />
          <Input label="Horário de vencimento" type="time" value={v.dueTime} onChange={set('dueTime')} />
          <div className="sm:col-span-2"><Checkbox label="Se cair em dia não útil, mover para o próximo dia útil" checked={v.businessDaysOnly} onChange={set('businessDaysOnly')} /></div>
        </div>
      </Modal>
    </>
  );
}

export default function Page() { return <Suspense><Tasks /></Suspense>; }
