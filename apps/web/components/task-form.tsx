'use client';

import { useState } from 'react';
import { useMembers } from './members';
import { ProcessSearch } from './process-search';
import { useSession } from './session';
import { Button, Checkbox, fieldErrors, Input, Modal, Select, Textarea, useToast } from './ui';
import { api, label, localToIso } from '@/lib/api';

export const PRIORITIES = ['baixa', 'normal', 'alta', 'urgente'];

/** Criação de tarefa (11.01), com pré-preenchimento vindo de publicação, prazo ou compromisso. */
export function NewTaskModal({ open, prefill, onClose, onDone }: { open: boolean; prefill: Record<string, string>; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const { me } = useSession();
  const { options } = useMembers();
  const init = () => ({ title: prefill.title ?? '', description: '', assigneeId: me!.user.id, priority: 'normal', dueAt: '', processId: prefill.processId ?? '', requiresApproval: false, approverId: '', effortMinutes: '', checklist: '' });
  const [v, setV] = useState(init);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submit = async () => {
    setBusy(true); setErr({});
    try {
      const checklist = v.checklist.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => ({ text: l.replace(/^!\s*/, ''), critical: l.startsWith('!') }));
      const r = await api('/tasks', { body: {
        title: v.title, description: v.description || null, assigneeId: v.assigneeId, priority: v.priority, dueAt: localToIso(v.dueAt), processId: v.processId || null,
        publicationId: prefill.publicationId || null, deadlineId: prefill.deadlineId || null, eventId: prefill.eventId || null, caseId: prefill.caseId || null,
        requiresApproval: v.requiresApproval, approverId: v.requiresApproval ? v.approverId || null : null, effortMinutes: v.effortMinutes ? Number(v.effortMinutes) : null, checklist,
      } });
      toast('Tarefa criada');
      setV(init());
      onDone(r.id);
    } catch (e) { setErr(fieldErrors(e)); toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Nova tarefa" wide footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={submit}>Criar tarefa</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Input label="Título" required value={v.title} onChange={set('title')} error={err.title} /></div>
        <Select label="Responsável" required value={v.assigneeId} onChange={set('assigneeId')} options={options} />
        <Select label="Prioridade" value={v.priority} onChange={set('priority')} options={PRIORITIES.map((p) => ({ value: p, label: label(p) }))} />
        <Input label="Vencimento (Brasília)" type="datetime-local" value={v.dueAt} onChange={set('dueAt')} />
        <Input label="Esforço previsto (min)" type="number" min={0} value={v.effortMinutes} onChange={set('effortMinutes')} />
        {!prefill.publicationId && <div className="sm:col-span-2"><ProcessSearch label="Processo (opcional)" value={v.processId} onChange={(id) => setV({ ...v, processId: id })} /></div>}
        <div className="sm:col-span-2"><Textarea label="Descrição" rows={3} value={v.description} onChange={set('description')} /></div>
        <div className="sm:col-span-2"><Textarea label="Checklist (uma linha por item; comece com ! para item crítico)" rows={3} value={v.checklist} onChange={set('checklist')} placeholder={'Ler a decisão\n! Conferir data fatal\nRedigir minuta'} /></div>
        <Checkbox label="Exige aprovação antes de concluir" checked={v.requiresApproval} onChange={set('requiresApproval')} />
        {v.requiresApproval && <Select label="Aprovador" value={v.approverId} onChange={set('approverId')} placeholder="Escolha" options={options.filter((o) => o.value !== v.assigneeId)} />}
      </div>
    </Modal>
  );
}
