'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useMembers } from '@/components/members';
import { ProcessSearch } from '@/components/process-search';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, ErrorBox, fieldErrors, Input, KV, Loading, Modal, PageHeader, Select, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, ApiError, fmtDate, fmtIso, isoToLocal, label, localToIso, todayIso } from '@/lib/api';

const TYPES = ['audiencia', 'pericia', 'reuniao', 'consulta', 'compromisso'];
const TZ = 'America/Sao_Paulo';
const dayKey = (d: string | Date) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const hm = (d: string) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

function Agenda() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const { options } = useMembers();
  const [view, setView] = useState('semana');
  const [anchor, setAnchor] = useState(todayIso());
  const [who, setWho] = useState('mine');
  const range = useMemo(() => {
    if (view === 'mes') { const first = `${anchor.slice(0, 7)}-01`; const start = addDays(first, -weekday(first)); return { start, days: 42 }; }
    if (view === 'lista') return { start: anchor, days: 30 };
    if (view === 'dia') return { start: anchor, days: 1 };
    return { start: addDays(anchor, -weekday(anchor)), days: 7 };
  }, [view, anchor]);
  const end = addDays(range.start, range.days);
  const qs = new URLSearchParams({ from: `${range.start}T00:00:00-03:00`, to: `${end}T00:00:00-03:00`, ...(who === 'mine' ? { mine: 'true' } : who ? { responsibleId: who } : {}) });
  const r = useApi(`/events?${qs}`);
  const days = Array.from({ length: range.days }, (_, i) => addDays(range.start, i));
  const byDay = (d: string) => {
    if (!r.data) return [];
    return [
      ...r.data.events.filter((e: any) => dayKey(e.startsAt) === d).map((e: any) => ({ kind: 'evento', id: e.id, at: e.startsAt, title: e.title, sub: `${hm(e.startsAt)}–${hm(e.endsAt)} · ${label(e.type)}`, tone: e.type === 'audiencia' ? 'urgente' : 'blue', link: `/agenda?evento=${e.id}` })),
      ...r.data.deadlines.filter((x: any) => x.date === d).map((x: any) => ({ kind: 'prazo', id: x.id, at: `${d}T23:59:00`, title: `Prazo: ${x.title}`, sub: x.confirmed ? 'data fatal validada' : 'calculada — falta validar', tone: 'critico', link: `/prazos/${x.id}` })),
      ...r.data.tasks.filter((t: any) => dayKey(t.dueAt) === d).map((t: any) => ({ kind: 'tarefa', id: t.id, at: t.dueAt, title: `Tarefa: ${t.title}`, sub: `vence ${hm(t.dueAt)}`, tone: 'neutral', link: `/tarefas/${t.id}` })),
    ].sort((a, b) => a.at.localeCompare(b.at));
  };
  const step = view === 'mes' ? 30 : view === 'lista' ? 30 : view === 'dia' ? 1 : 7;
  const title = view === 'mes' ? new Date(`${anchor}T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${fmtIso(range.start)} – ${fmtIso(addDays(end, -1))}`;
  const prefill = Object.fromEntries(['publicationId', 'processId', 'court', 'type'].map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v));

  return (
    <>
      <PageHeader title="Agenda" subtitle="Audiências, perícias e reuniões, com prazos e tarefas do período."
        actions={<>{can('agenda', 'create') && <Button onClick={() => router.push('/agenda?novo=1')}>Novo compromisso</Button>}</>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex gap-1"><Button variant="secondary" size="sm" onClick={() => setAnchor(addDays(anchor, -step))} aria-label="Anterior">←</Button>
          <Button variant="secondary" size="sm" onClick={() => setAnchor(todayIso())}>Hoje</Button>
          <Button variant="secondary" size="sm" onClick={() => setAnchor(addDays(anchor, step))} aria-label="Próximo">→</Button></div>
        <h2 className="text-lg font-semibold capitalize">{title}</h2>
        <div className="ml-auto w-56"><Select label="De quem" value={who} onChange={(e) => setWho(e.target.value)} options={[{ value: 'mine', label: 'Minha agenda' }, { value: '', label: 'Todos (visíveis para mim)' }, ...options]} /></div>
      </div>
      <Tabs value={view} onChange={setView} tabs={[{ key: 'dia', label: 'Dia' }, { key: 'semana', label: 'Semana' }, { key: 'mes', label: 'Mês' }, { key: 'lista', label: 'Lista (30 dias)' }]} />
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : view === 'mes' ? (
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 text-xs dark:border-slate-700 dark:bg-slate-700">
          {['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'].map((d) => <div key={d} className="bg-slate-50 p-1 text-center font-semibold uppercase dark:bg-slate-800">{d}</div>)}
          {days.map((d) => {
            const items = byDay(d);
            return (
              <div key={d} className={clsx('min-h-24 bg-white p-1 dark:bg-slate-900', d.slice(0, 7) !== anchor.slice(0, 7) && 'opacity-50', d === todayIso() && 'ring-2 ring-inset ring-action')}>
                <p className="font-medium">{Number(d.slice(8))}</p>
                <ul className="space-y-0.5">{items.slice(0, 4).map((i) => <li key={i.kind + i.id} className="truncate"><Link href={i.link} className={clsx('hover:underline', i.tone === 'critico' && 'text-critical', i.tone === 'urgente' && 'text-orange-700')}>{i.title}</Link></li>)}
                  {items.length > 4 && <li><button className="text-action" onClick={() => { setAnchor(d); setView('dia'); }}>+{items.length - 4} mais</button></li>}</ul>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={clsx('grid gap-3', view === 'semana' && 'lg:grid-cols-7')}>
          {days.filter((d) => view !== 'lista' || byDay(d).length).map((d) => (
            <section key={d} aria-label={fmtIso(d)} className={clsx('rounded-xl border bg-white p-3 dark:bg-slate-900', d === todayIso() ? 'border-action' : 'border-slate-200 dark:border-slate-700')}>
              <h3 className="mb-2 text-sm font-semibold">{new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' })}</h3>
              <ul className="space-y-2">
                {byDay(d).map((i) => (
                  <li key={i.kind + i.id} className="text-sm"><Link href={i.link} className="block rounded border-l-4 border-slate-300 pl-2 hover:bg-slate-50 dark:hover:bg-slate-800" style={{ borderColor: i.tone === 'critico' ? '#DC2626' : i.tone === 'urgente' ? '#EA580C' : i.tone === 'blue' ? '#2563EB' : undefined }}>
                    <span className="block font-medium">{i.title}</span><span className="block text-xs text-slate-600">{i.sub}</span></Link></li>
                ))}
                {!byDay(d).length && <li className="text-xs text-slate-400">—</li>}
              </ul>
            </section>
          ))}
          {view === 'lista' && !days.some((d) => byDay(d).length) && <p className="text-sm text-slate-500">Nada nos próximos 30 dias.</p>}
        </div>
      )}
      <FeedCard />
      <EventForm open={sp.get('novo') === '1'} prefill={prefill} onClose={() => router.replace('/agenda')} onDone={(id) => { r.reload(); router.replace(`/agenda?evento=${id}`); }} />
      {sp.get('evento') && <EventDetail id={sp.get('evento')!} onClose={() => router.replace('/agenda')} onChange={r.reload} />}
    </>
  );
}

function FeedCard() {
  const toast = useToast();
  const st = useApi('/events/feed');
  const [url, setUrl] = useState<string | null>(null);
  const create = async () => { try { const x = await api('/events/feed', { method: 'POST' }); setUrl(x.url); st.reload(); } catch (e) { toast((e as Error).message, 'erro'); } };
  const revoke = async () => { try { await api('/events/feed', { method: 'DELETE' }); setUrl(null); st.reload(); toast('Link revogado'); } catch (e) { toast((e as Error).message, 'erro'); } };
  return (
    <Card title="Assinar no Google Agenda, Outlook ou Apple" className="mt-6">
      <p className="text-sm text-slate-600">Exportação somente-leitura (iCalendar) dos seus compromissos e prazos. Alterações feitas lá não voltam para o THEMIS. Sincronização bidirecional ainda não está disponível.</p>
      {url ? (
        <div className="mt-3 space-y-2"><p className="text-sm font-medium">Copie o link agora — ele não será mostrado de novo:</p>
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Link do calendário" className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs" />
          <p className="text-xs text-slate-500">Quem tiver o link vê títulos e horários dos seus compromissos (detalhes de processos em segredo são ocultados). Revogue se ele vazar.</p></div>
      ) : <p className="mt-2 text-sm">{st.data ? `Link ativo desde ${fmtDate(st.data.createdAt, true)}.` : 'Nenhum link ativo.'}</p>}
      <div className="mt-3 flex gap-2"><Button size="sm" variant="secondary" onClick={create}>{st.data ? 'Gerar novo link (revoga o anterior)' : 'Gerar link'}</Button>{st.data && <Button size="sm" variant="ghost" onClick={revoke}>Revogar</Button>}</div>
    </Card>
  );
}

function EventForm({ open, prefill, event, onClose, onDone }: { open: boolean; prefill?: Record<string, string>; event?: any; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const { me } = useSession();
  const { options } = useMembers();
  const p = prefill ?? {};
  const [v, setV] = useState(() => ({
    type: event?.type ?? p.type ?? 'audiencia', title: event?.title ?? '', startsAt: isoToLocal(event?.startsAt) || '', endsAt: isoToLocal(event?.endsAt) || '', location: event?.location ?? '', room: event?.room ?? '', link: event?.link ?? '',
    court: event?.court ?? p.court ?? '', modality: event?.modality ?? 'presencial', agenda: event?.agenda ?? '', processId: event?.processId ?? p.processId ?? '', contactId: event?.contactId ?? '', responsibleId: event?.responsibleId ?? me!.user.id, participantIds: (event?.participantIds ?? []) as string[], reason: '',
  }));
  const [conflicts, setConflicts] = useState<any[] | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const submit = async (force = false) => {
    setErr({});
    const body: any = { type: v.type, title: v.title, startsAt: localToIso(v.startsAt), endsAt: localToIso(v.endsAt), location: v.location || null, room: v.room || null, link: v.link || null, court: v.court || null, modality: v.modality || null,
      agenda: v.agenda || null, processId: v.processId || null, contactId: v.contactId || null, responsibleId: v.responsibleId, participantIds: v.participantIds, force };
    if (!event && p.publicationId) body.publicationId = p.publicationId;
    if (event) body.reason = v.reason || null;
    try {
      const x = await api(event ? `/events/${event.id}` : '/events', { method: event ? 'PATCH' : 'POST', body });
      toast(force ? 'Salvo apesar do conflito (registrado na auditoria)' : 'Compromisso salvo'); setConflicts(null); onDone(x.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body?.conflicts) setConflicts(e.body.conflicts);
      else { setErr(fieldErrors(e)); toast((e as Error).message, 'erro'); }
    }
  };
  const resched = event && (localToIso(v.startsAt) !== localToIso(isoToLocal(event.startsAt)));
  return (
    <Modal open={open} onClose={onClose} title={event ? 'Alterar compromisso' : 'Novo compromisso'} wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button>{conflicts ? <Button variant="danger" onClick={() => submit(true)}>Salvar mesmo assim</Button> : <Button onClick={() => submit(false)}>Salvar</Button>}</>}>
      {conflicts && (
        <div role="alert" className="mb-3 rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900">
          <p className="font-medium">Conflito de horário com:</p>
          <ul className="list-disc pl-5">{conflicts.map((c) => <li key={c.id}>{c.title} — {fmtDate(c.startsAt, true)}</li>)}</ul>
          <p className="mt-1 text-xs">Ajuste o horário ou confirme para salvar mesmo assim.</p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Tipo" value={v.type} onChange={set('type')} options={TYPES.map((t) => ({ value: t, label: label(t) }))} />
        <Input label="Título" required value={v.title} onChange={set('title')} error={err.title} />
        <Input label="Início (Brasília)" type="datetime-local" required value={v.startsAt} onChange={(e) => setV({ ...v, startsAt: e.target.value, endsAt: v.endsAt && v.endsAt > e.target.value ? v.endsAt : e.target.value ? isoToLocal(new Date(new Date(localToIso(e.target.value)!).getTime() + 3_600_000).toISOString()) : '' })} />
        <Input label="Fim (Brasília)" type="datetime-local" required value={v.endsAt} onChange={set('endsAt')} />
        <Select label="Modalidade" value={v.modality} onChange={set('modality')} options={['presencial', 'video', 'telefone'].map((m) => ({ value: m, label: label(m) }))} />
        {v.modality === 'video' ? <Input label="Link da sala (https)" value={v.link} onChange={set('link')} error={err.link} /> : <Input label="Local" value={v.location} onChange={set('location')} />}
        <Input label="Tribunal / vara" value={v.court} onChange={set('court')} />
        <Input label="Sala" value={v.room} onChange={set('room')} />
        <Select label="Responsável" value={v.responsibleId} onChange={set('responsibleId')} options={options} />
        {!p.publicationId && !event && <ProcessSearch label="Processo (opcional)" value={v.processId} onChange={(id) => setV({ ...v, processId: id })} />}
        {['consulta', 'reuniao'].includes(v.type) && <ContactPicker label="Cliente / contato" value={v.contactId} onChange={(id) => setV({ ...v, contactId: id })} />}
        <div className="sm:col-span-2"><Textarea label="Pauta" rows={2} value={v.agenda} onChange={set('agenda')} /></div>
        <fieldset className="sm:col-span-2"><legend className="text-sm font-medium">Participantes internos</legend>
          <div className="mt-1 flex flex-wrap gap-3">{options.filter((o) => o.value !== v.responsibleId).map((o) => <Checkbox key={o.value} label={o.label} checked={v.participantIds.includes(o.value)} onChange={(e) => setV({ ...v, participantIds: e.target.checked ? [...v.participantIds, o.value] : v.participantIds.filter((x) => x !== o.value) })} />)}</div>
        </fieldset>
        {event && <div className="sm:col-span-2"><Input label={resched ? 'Motivo da redesignação' : 'Motivo da alteração'} required={!!resched} value={v.reason} onChange={set('reason')} /></div>}
      </div>
    </Modal>
  );
}

function EventDetail({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  const toast = useToast();
  const { can } = useSession();
  const { name, options } = useMembers();
  const r = useApi(`/events/${id}`);
  const [edit, setEdit] = useState(false);
  const [cancel, setCancel] = useState('');
  const [mode, setMode] = useState<'' | 'ata' | 'cancelar'>('');
  const [m, setM] = useState({ decisions: '', requestedDocs: '', notes: '', outcome: 'realizado', followUps: [] as any[] });
  const [chosen, setChosen] = useState<number[]>([]);
  if (r.loading) return <Modal open onClose={onClose} title="Compromisso"><Loading /></Modal>;
  if (r.error) return <Modal open onClose={onClose} title="Compromisso"><ErrorBox error={r.error} /></Modal>;
  const e = r.data;
  const canEdit = can('agenda', 'edit');
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); setMode(''); r.reload(); onChange(); } catch (x) { toast((x as Error).message, 'erro'); } };
  const started = new Date(e.startsAt) <= new Date();
  const fu = e.minutes?.followUps ?? [];
  return (
    <>
      <Modal open={!edit} onClose={onClose} title={`${label(e.type)}: ${e.title}`} wide
        footer={canEdit && e.status === 'agendado' ? <>
          <Button variant="ghost" onClick={() => setMode('cancelar')}>Cancelar compromisso</Button>
          <Button variant="secondary" onClick={() => setEdit(true)}>Alterar / redesignar</Button>
          {started && <Button onClick={() => setMode('ata')}>Registrar ata</Button>}
        </> : undefined}>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2"><Badge tone="blue">{label(e.status)}</Badge>{e.modality && <Badge>{label(e.modality)}</Badge>}</div>
          <KV items={[['Quando', `${fmtDate(e.startsAt, true)} – ${hm(e.endsAt)} (horário de Brasília)`], ['Local', [e.location, e.room].filter(Boolean).join(' · ') || '—'], ['Link', e.link ? <a key="l" className="text-action hover:underline" href={e.link} target="_blank" rel="noopener noreferrer">{e.link}</a> : '—'],
            ['Tribunal', e.court], ['Responsável', name(e.responsibleId)], ['Participantes', e.participantIds.map(name).join(', ') || '—'], ['Cliente', e.contact?.name ?? '—'],
            ['Processo', e.processId ? <Link key="p" className="text-action hover:underline" href={`/processos/${e.processId}`}>abrir</Link> : '—']]} />
          {e.agenda && <div><p className="text-sm font-medium">Pauta</p><p className="whitespace-pre-wrap text-sm">{e.agenda}</p></div>}
          {e.minutes && (
            <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
              <p className="font-medium">Ata — {label(e.minutes.outcome ?? e.status)} · {fmtDate(e.minutes.recordedAt, true)} por {name(e.minutes.recordedById)}</p>
              {e.minutes.decisions && <p className="mt-1"><strong>Decisões:</strong> {e.minutes.decisions}</p>}
              {e.minutes.requestedDocs && <p><strong>Documentos solicitados:</strong> {e.minutes.requestedDocs}</p>}
              {e.minutes.notes && <p><strong>Notas:</strong> {e.minutes.notes}</p>}
              <p className="mt-1 text-xs text-slate-500">Sem gravação ou transcrição: o registro é feito pela equipe.</p>
              {fu.length > 0 && (
                <div className="mt-3"><p className="font-medium">Encaminhamentos propostos</p>
                  <ul className="space-y-1">{fu.map((f: any, i: number) => (
                    <li key={i}>{f.createdTaskId ? <span>✓ {f.title} — <Link className="text-action hover:underline" href={`/tarefas/${f.createdTaskId}`}>tarefa criada</Link></span>
                      : <Checkbox label={`${f.title} (${f.kind}${f.dueDate ? `, até ${fmtIso(f.dueDate)}` : ''}${f.assigneeId ? `, ${name(f.assigneeId)}` : ''})`} checked={chosen.includes(i)} onChange={(x) => setChosen(x.target.checked ? [...chosen, i] : chosen.filter((c) => c !== i))} />}</li>
                  ))}</ul>
                  {can('tarefas', 'create') && fu.some((f: any) => !f.createdTaskId) && <Button size="sm" className="mt-2" disabled={!chosen.length} onClick={() => run(() => api(`/events/${id}/followups`, { body: { indexes: chosen } }).then(() => setChosen([])), 'Tarefas criadas')}>Criar tarefas selecionadas</Button>}
                  <p className="mt-1 text-xs text-slate-500">Nada é criado automaticamente: escolha o que vira tarefa.</p>
                </div>
              )}
            </div>
          )}
          {e.tasks.length > 0 && <div><p className="text-sm font-medium">Tarefas vinculadas</p><ul className="text-sm">{e.tasks.map((t: any) => <li key={t.id}><Link className="text-action hover:underline" href={`/tarefas/${t.id}`}>{t.title}</Link> · {label(t.status)}</li>)}</ul></div>}
          {mode === 'cancelar' && (
            <div className="space-y-2 rounded-lg border border-red-200 p-3"><Textarea label="Motivo do cancelamento" required rows={2} value={cancel} onChange={(x) => setCancel(x.target.value)} />
              <Button size="sm" variant="danger" disabled={cancel.trim().length < 3} onClick={() => run(() => api(`/events/${id}/cancel`, { body: { reason: cancel.trim() } }), 'Compromisso cancelado')}>Confirmar cancelamento</Button></div>
          )}
          {mode === 'ata' && (
            <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <Select label="Resultado" value={m.outcome} onChange={(x) => setM({ ...m, outcome: x.target.value })} options={[{ value: 'realizado', label: 'Realizado' }, { value: 'redesignado', label: 'Redesignado' }, { value: 'nao_realizado', label: 'Não realizado' }]} />
              <Textarea label="Decisões / ocorrências" rows={3} value={m.decisions} onChange={(x) => setM({ ...m, decisions: x.target.value })} />
              <Textarea label="Documentos solicitados" rows={2} value={m.requestedDocs} onChange={(x) => setM({ ...m, requestedDocs: x.target.value })} />
              <Textarea label="Notas" rows={2} value={m.notes} onChange={(x) => setM({ ...m, notes: x.target.value })} />
              <div><p className="text-sm font-medium">Encaminhamentos</p>
                {m.followUps.map((f, i) => (
                  <div key={i} className="mt-2 grid gap-2 sm:grid-cols-4">
                    <Input label="O quê" value={f.title} onChange={(x) => setM({ ...m, followUps: m.followUps.map((y, j) => (j === i ? { ...y, title: x.target.value } : y)) })} />
                    <Select label="Tipo" value={f.kind} options={[{ value: 'tarefa', label: 'Tarefa' }, { value: 'prazo', label: 'Prazo' }, { value: 'documento', label: 'Documento' }]} onChange={(x) => setM({ ...m, followUps: m.followUps.map((y, j) => (j === i ? { ...y, kind: x.target.value } : y)) })} />
                    <Input label="Até" type="date" value={f.dueDate} onChange={(x) => setM({ ...m, followUps: m.followUps.map((y, j) => (j === i ? { ...y, dueDate: x.target.value } : y)) })} />
                    <Select label="Quem" value={f.assigneeId} placeholder="—" options={options} onChange={(x) => setM({ ...m, followUps: m.followUps.map((y, j) => (j === i ? { ...y, assigneeId: x.target.value } : y)) })} />
                  </div>
                ))}
                <Button size="sm" variant="ghost" onClick={() => setM({ ...m, followUps: [...m.followUps, { title: '', kind: 'tarefa', dueDate: '', assigneeId: '' }] })}>+ encaminhamento</Button>
              </div>
              <Button size="sm" onClick={() => run(() => api(`/events/${id}/minutes`, { body: { ...m, decisions: m.decisions || null, requestedDocs: m.requestedDocs || null, notes: m.notes || null,
                followUps: m.followUps.filter((f) => f.title.trim()).map((f) => ({ title: f.title.trim(), kind: f.kind, dueDate: f.dueDate || null, assigneeId: f.assigneeId || null })) } }), 'Ata registrada')}>Salvar ata</Button>
            </div>
          )}
        </div>
      </Modal>
      {edit && <EventForm open event={e} onClose={() => setEdit(false)} onDone={() => { setEdit(false); r.reload(); onChange(); }} />}
    </>
  );
}

export default function Page() { return <Suspense><Agenda /></Suspense>; }
