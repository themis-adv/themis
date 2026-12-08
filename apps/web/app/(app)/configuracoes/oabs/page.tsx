'use client';

import { useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Empty, ErrorBox, fieldErrors, Input, Loading, Modal, PageHeader, Select, Table, useApi, useToast } from '@/components/ui';
import { api, fmtDate, fmtIso, label } from '@/lib/api';

const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const TONE: Record<string, 'green' | 'critico' | 'atencao' | 'neutral'> = { ativo: 'green', falha: 'critico', pendente: 'atencao', pausado: 'neutral', nao_configurado: 'atencao' };

// 09.01 OABs monitoradas e cobertura real da captura
export default function Oabs() {
  const { can } = useSession();
  const toast = useToast();
  const { options, name } = useMembers();
  const r = useApi('/oabs');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const d = r.data;
  const manage = can('configuracoes', 'edit');
  const capture = async (id: string) => {
    setBusy(id);
    try {
      const x = await api(`/oabs/${id}/capture`, { method: 'POST' });
      if (x.status === 'ok') toast(`Captura concluída: ${x.created} nova(s), ${x.duplicates} já existente(s) (${fmtIso(x.from)} a ${fmtIso(x.to)})`);
      else if (x.status === 'erro') toast(x.kind === 'geo' ? 'O DJEN recusou a consulta: o servidor precisa estar no Brasil.' : `Falha na captura: ${x.error}`, 'erro');
      else toast('OAB inativa: captura ignorada');
      r.reload();
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(''); }
  };
  return (
    <>
      <PageHeader title="OABs monitoradas" subtitle={`${d.rows.filter((o: any) => o.active).length} de ${d.limit} OAB(s) ativas no plano`}
        actions={manage && <Button disabled={d.rows.filter((o: any) => o.active).length >= d.limit} onClick={() => setOpen(true)}>Adicionar OAB</Button>} />
      <Card title="Cobertura" className="mb-6">
        <p className="text-sm">{d.coverage.djen}</p>
        <p className="mt-2 text-sm font-medium">Não coberto pela captura automática:</p>
        <ul className="list-disc pl-5 text-sm">{d.coverage.naoCoberto.map((x: string) => <li key={x}>{x}</li>)}</ul>
        <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900">{d.coverage.requisito}</p>
        {!d.captureEnabled && <p className="mt-2 text-sm text-critical">Captura desativada neste servidor (DJEN_ENABLED=0).</p>}
      </Card>
      {!d.rows.length ? <Empty title="Nenhuma OAB cadastrada">Cadastre as OABs dos advogados do escritório para capturar publicações do DJEN.</Empty> : (
        <Table caption="OABs" head={['OAB', 'Advogado', 'Status', 'Última captura', 'Consultado até', '']}>
          {d.rows.map((o: any) => (
            <tr key={o.id}>
              <td className="font-medium">{o.number}/{o.uf}</td>
              <td>{o.lawyerName ?? '—'}{o.lawyerUserId && <span className="block text-xs text-slate-500">{name(o.lawyerUserId)}</span>}</td>
              <td><Badge tone={o.active ? TONE[o.status] ?? 'neutral' : 'neutral'}>{o.active ? label(o.status) : 'Inativa'}</Badge>{o.statusReason && <span className="block max-w-xs text-xs text-slate-600">{o.statusReason}</span>}</td>
              <td className="text-xs">{o.lastCaptureAt ? fmtDate(o.lastCaptureAt, true) : 'nunca'}{o.lastCaptureOkAt && <span className="block text-slate-500">ok: {fmtDate(o.lastCaptureOkAt, true)}</span>}</td>
              <td className="text-xs">{o.capturedUntil ? fmtDate(o.capturedUntil) : '—'}</td>
              <td className="space-x-2 whitespace-nowrap text-right">
                {can('publicacoes', 'create') && o.active && <Button size="sm" variant="secondary" loading={busy === o.id} onClick={() => capture(o.id)}>Capturar agora</Button>}
                {manage && <Button size="sm" variant="ghost" onClick={async () => { await api(`/oabs/${o.id}`, { method: 'PATCH', body: { active: !o.active } }).then(r.reload).catch((e) => toast(e.message, 'erro')); }}>{o.active ? 'Desativar' : 'Reativar'}</Button>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <NewOab open={open} options={options} onClose={() => setOpen(false)} onDone={() => { setOpen(false); r.reload(); }} />
    </>
  );
}

function NewOab({ open, options, onClose, onDone }: { open: boolean; options: { value: string; label: string }[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ number: '', uf: 'SP', lawyerName: '', lawyerUserId: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const submit = async () => {
    try { await api('/oabs', { body: { number: v.number, uf: v.uf, lawyerName: v.lawyerName || null, lawyerUserId: v.lawyerUserId || null } }); toast('OAB adicionada'); onDone(); }
    catch (e) { setErr(fieldErrors(e)); toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Adicionar OAB" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit}>Adicionar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Número" required value={v.number} onChange={set('number')} error={err.number} inputMode="numeric" />
        <Select label="UF" value={v.uf} onChange={set('uf')} options={UFS.map((u) => ({ value: u, label: u }))} />
        <Input label="Nome do advogado" value={v.lawyerName} onChange={set('lawyerName')} />
        <Select label="Usuário no escritório" value={v.lawyerUserId} onChange={set('lawyerUserId')} placeholder="Nenhum" options={options} />
      </div>
    </Modal>
  );
}
