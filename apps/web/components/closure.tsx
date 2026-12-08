'use client';

import { useEffect, useState } from 'react';
import { api, label } from '@/lib/api';
import { Badge, Button, Checkbox, Input, Loading, Modal, Select, Textarea, useToast } from './ui';

const OUTCOMES = ['procedente', 'parcialmente_procedente', 'improcedente', 'acordo', 'extinto_sem_merito', 'desistencia', 'outro'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** 19.01/19.02 Encerramento com checklist: item pendente exige confirmação ou exceção justificada. */
export function ClosureModal({ type, id, open, onClose, onDone }: { type: 'case' | 'process'; id: string; open: boolean; onClose: () => void; onDone: (note?: string) => void }) {
  const toast = useToast();
  const [items, setItems] = useState<any[] | null>(null);
  const [ans, setAns] = useState<Record<string, { confirmed?: boolean; exception?: string }>>({});
  const [out, setOut] = useState({ outcome: 'procedente', success: 'exito', decidedAt: today(), finalJudgmentAt: '', amount: '', notes: '', stopMonitoring: true });
  const [reason, setReason] = useState('');
  const [summary, setSummary] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setItems(null); setAns({}); setMissing([]);
    api(`/closure/${type}/${id}`).then((x) => setItems(x.items)).catch((e) => toast(e.message, 'erro'));
  }, [open, type, id, toast]);
  const set = (k: string, v: { confirmed?: boolean; exception?: string }) => setAns({ ...ans, [k]: { ...ans[k], ...v } });
  const submit = async () => {
    setBusy(true);
    try {
      const body: any = { answers: Object.entries(ans).map(([key, v]) => ({ key, confirmed: v.confirmed, exception: v.exception || null })), reason };
      if (type === 'process') body.process = { ...out, finalJudgmentAt: out.finalJudgmentAt || null, amountCents: out.amount ? Math.round(Number(out.amount.replace(/\./g, '').replace(',', '.')) * 100) : null, notes: out.notes || undefined };
      else body.caseSummary = summary || null;
      delete body.process?.amount;
      const x = await api(`/closure/${type}/${id}/close`, { body });
      onDone(x.result?.note);
    } catch (e: any) {
      setMissing(e.body?.missing ?? []);
      toast(e.message, 'erro');
    } finally { setBusy(false); }
  };
  return (
    <Modal wide open={open} onClose={onClose} title={type === 'process' ? 'Encerrar processo' : 'Concluir caso'} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={submit}>Encerrar</Button></>}>
      {!items ? <Loading /> : (
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Checklist de encerramento</legend>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {items.map((it) => (
                <li key={it.key} className={`p-3 text-sm ${missing.includes(it.label) ? 'bg-red-50' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{it.label}</p>
                      <p className="text-xs text-slate-600">{it.detail}</p>
                    </div>
                    {it.auto ? <Badge tone={it.ok ? 'green' : 'atencao'}>{it.ok ? 'OK' : 'Pendente'}</Badge>
                      : <Checkbox label="Confirmo" checked={!!ans[it.key]?.confirmed} onChange={(e) => set(it.key, { confirmed: e.target.checked })} />}
                  </div>
                  {((it.auto && !it.ok) || (!it.auto && !ans[it.key]?.confirmed)) && (
                    <div className="mt-2"><Input label="Exceção justificada (se for encerrar mesmo assim)" value={ans[it.key]?.exception ?? ''} onChange={(e) => set(it.key, { exception: e.target.value })} /></div>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-500">Exceções ficam registradas com seu nome e o motivo. Valores a receber continuam ativos no financeiro.</p>
          </fieldset>
          {type === 'process' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Resultado" value={out.outcome} onChange={(e) => setOut({ ...out, outcome: e.target.value })} options={OUTCOMES.map((v) => ({ value: v, label: label(v) }))} />
              <Select label="Categoria de êxito" value={out.success} onChange={(e) => setOut({ ...out, success: e.target.value })} options={['exito', 'parcial', 'sem_exito', 'nao_aplicavel'].map((v) => ({ value: v, label: label(v) }))} />
              <Input label="Data da decisão" type="date" required value={out.decidedAt} onChange={(e) => setOut({ ...out, decidedAt: e.target.value })} />
              <Input label="Trânsito em julgado" type="date" value={out.finalJudgmentAt} onChange={(e) => setOut({ ...out, finalJudgmentAt: e.target.value })} />
              <Input label="Resultado econômico (R$)" hint="Ganho, condenação ou acordo. Não é receita do escritório." inputMode="decimal" value={out.amount} onChange={(e) => setOut({ ...out, amount: e.target.value })} />
              <div className="sm:col-span-2"><Textarea label="Observações" value={out.notes} onChange={(e) => setOut({ ...out, notes: e.target.value })} /></div>
              <div className="sm:col-span-2"><Checkbox label="Suspender o monitoramento" checked={out.stopMonitoring} onChange={(e) => setOut({ ...out, stopMonitoring: e.target.checked })} /></div>
              <p className="text-xs text-slate-500 sm:col-span-2">A classificação interna não substitui a leitura integral da decisão.</p>
            </div>
          ) : <Textarea label="Resumo do encerramento" value={summary} onChange={(e) => setSummary(e.target.value)} />}
          <Textarea label="Motivo do encerramento" required value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}
    </Modal>
  );
}

export function ArchiveModal({ type, id, open, onClose, onDone }: { type: 'case' | 'process'; id: string; open: boolean; onClose: () => void; onDone: (note?: string) => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [stop, setStop] = useState(true);
  return (
    <Modal open={open} onClose={onClose} title="Arquivar" footer={<Button onClick={async () => { try { const x = await api(`/closure/${type}/${id}/archive`, { body: { reason, stopMonitoring: stop } }); onDone(x.note); } catch (e) { toast((e as Error).message, 'erro'); } }}>Arquivar</Button>}>
      <p className="mb-3 text-sm text-slate-600">Arquivar retira da carteira ativa sem apagar nada. Valores a receber continuam ativos.</p>
      <Textarea label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} />
      {type === 'process' && <div className="mt-3"><Checkbox label="Suspender o monitoramento" checked={stop} onChange={(e) => setStop(e.target.checked)} /></div>}
    </Modal>
  );
}
