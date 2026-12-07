'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Button, ButtonLink, ErrorBox, fieldErrors, Input, Loading, Modal, PageHeader, Select, Textarea, useApi, useToast } from '@/components/ui';
import { api, label } from '@/lib/api';

const STAGES = ['novo', 'triagem', 'consulta', 'proposta', 'contratado', 'perdido'];
const SOURCES = ['indicacao', 'organico', 'espontaneo', 'redes_sociais', 'evento', 'outro'];

// Funil comercial Kanban (05.02)
function Funnel() {
  const sp = useSearchParams();
  const router = useRouter();
  const { me, can } = useSession();
  const toast = useToast();
  const leads = useApi('/crm/leads');
  const { options } = useMembers();
  const [drag, setDrag] = useState<string | null>(null);
  const [lost, setLost] = useState<{ id: string; reason: string } | null>(null);
  const [f, setF] = useState<any>({ name: '', email: '', phone: '', source: 'indicacao', sourceDetail: '', area: '', story: '', ownerId: me!.user.id, nextAction: '', nextActionAt: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const newOpen = sp.get('novo') === 'lead';
  const move = async (id: string, stage: string, reason?: string) => {
    if (stage === 'perdido' && !reason) { setLost({ id, reason: '' }); return; }
    try { await api(`/crm/leads/${id}/move`, { body: { stage, reason } }); leads.reload(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <>
      <PageHeader title="CRM" subtitle="Funil de captação. Mover um card registra a transição na auditoria."
        actions={<>
          <ButtonLink variant="secondary" href="/crm/atendimentos">Atendimentos</ButtonLink>
          <ButtonLink variant="secondary" href="/crm/relatorio">Relatório</ButtonLink>
          {can('crm', 'create') && <Button onClick={() => router.push('/crm?novo=lead')}>Novo lead</Button>}
        </>} />
      {leads.loading ? <Loading /> : leads.error ? <ErrorBox error={leads.error} /> : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {STAGES.map((s) => {
            const cards = leads.data.filter((l: any) => l.stage === s);
            return (
              <section key={s} aria-label={label(s)} className="w-72 shrink-0 rounded-xl bg-slate-100 p-3 dark:bg-slate-900"
                onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) move(drag, s); setDrag(null); }}>
                <h2 className="mb-3 flex justify-between px-1 text-sm font-semibold text-navy dark:text-white">{label(s)} <span className="text-slate-500">{cards.length}</span></h2>
                <ul className="space-y-2">
                  {cards.map((l: any) => (
                    <li key={l.id} draggable={can('crm', 'edit')} onDragStart={() => setDrag(l.id)} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-800">
                      <Link href={`/crm/leads/${l.id}`} className="font-medium text-navy hover:underline dark:text-white">{l.name}</Link>
                      <p className="text-xs text-slate-500">{label(l.source)}{l.area ? ` · ${l.area}` : ''}</p>
                      {l.nextAction && <p className={`mt-1 text-xs ${l.nextActionAt && new Date(l.nextActionAt) < new Date() ? 'font-medium text-urgent' : 'text-slate-600'}`}>
                        {l.nextActionAt && new Date(l.nextActionAt) < new Date() ? 'Atrasada: ' : 'Próxima: '}{l.nextAction}</p>}
                      {l.stage === 'perdido' && l.lostReason && <p className="mt-1 text-xs text-slate-500">Motivo: {l.lostReason}</p>}
                      {can('crm', 'edit') && (
                        <label className="mt-2 block text-xs text-slate-500">Mover para{' '}
                          <select className="ml-1 rounded border border-slate-200 text-xs" value="" onChange={(e) => e.target.value && move(l.id, e.target.value)}>
                            <option value="">…</option>
                            {STAGES.filter((x) => x !== s && x !== 'contratado').map((x) => <option key={x} value={x}>{label(x)}</option>)}
                          </select>
                        </label>
                      )}
                    </li>
                  ))}
                </ul>
                {s === 'contratado' && <p className="mt-2 px-1 text-[11px] text-slate-500">Leads chegam aqui pela conversão em caso.</p>}
              </section>
            );
          })}
        </div>
      )}
      <Modal open={!!lost} onClose={() => setLost(null)} title="Motivo da perda"
        footer={<Button disabled={!lost?.reason.trim()} onClick={() => { move(lost!.id, 'perdido', lost!.reason); setLost(null); }}>Confirmar</Button>}>
        <Textarea label="Motivo" required value={lost?.reason ?? ''} onChange={(e) => setLost({ ...lost!, reason: e.target.value })} />
      </Modal>
      <Modal open={newOpen} onClose={() => router.replace('/crm')} title="Novo lead" wide
        footer={<Button onClick={async () => {
          setErrors({});
          const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? null : v]));
          try { await api('/crm/leads', { body }); router.replace('/crm'); leads.reload(); toast('Lead criado'); }
          catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); }
        }}>Salvar</Button>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Nome" required value={f.name} error={errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="E-mail" type="email" value={f.email} error={errors.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <Input label="Telefone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <Input label="Área" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} />
          <Select label="Origem" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} options={SOURCES.map((s) => ({ value: s, label: label(s) }))} />
          <Input label="Detalhe da origem" hint="Ex.: quem indicou" value={f.sourceDetail} onChange={(e) => setF({ ...f, sourceDetail: e.target.value })} />
          <Select label="Responsável" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })} options={options} />
          <Input label="Próxima ação" value={f.nextAction} onChange={(e) => setF({ ...f, nextAction: e.target.value })} />
          <Input label="Data da próxima ação" type="datetime-local" value={f.nextActionAt} onChange={(e) => setF({ ...f, nextActionAt: e.target.value })} />
          <div className="sm:col-span-2"><Textarea label="Relato" value={f.story} onChange={(e) => setF({ ...f, story: e.target.value })} /></div>
        </div>
        <p className="mt-3 text-xs text-slate-500">Registre apenas o necessário e respeite as regras de publicidade da advocacia (Provimento 205/2021 do CFOAB).</p>
      </Modal>
    </>
  );
}
export default function Page() { return <Suspense><Funnel /></Suspense>; }
