'use client';

import { useState } from 'react';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, fieldErrors, Input, Loading, Modal, PageHeader, Select, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtIso, label } from '@/lib/api';

const KINDS = ['feriado', 'suspensao_prazos', 'expediente_encerrado', 'calendario_conferido'];
const SCOPES = ['tribunal', 'comarca', 'nacional_extra'];

// 10.03 Calendário forense: entradas entram como pendentes; só aprovadas afetam o cálculo.
export default function ForensicCalendar() {
  const { can } = useSession();
  const toast = useToast();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [court, setCourt] = useState('');
  const [status, setStatus] = useState('');
  const r = useApi(`/calendar?${new URLSearchParams(Object.entries({ year, court, status }).filter(([, v]) => v))}`);
  const [sel, setSel] = useState<string[]>([]);
  const [modal, setModal] = useState<'' | 'novo' | 'importar' | 'sugerir'>('');
  const [revoke, setRevoke] = useState<string | null>(null);
  const manage = can('configuracoes', 'edit');
  const approver = manage && can('prazos', 'approve');
  const act = async (fn: () => Promise<any>, ok: (x: any) => string) => {
    try { const x = await fn(); toast(ok(x)); setSel([]); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const pending = r.data?.rows.filter((x: any) => x.status === 'pendente') ?? [];
  return (
    <>
      <PageHeader title="Calendário forense" subtitle="Feriados locais, suspensões e expedientes encerrados. Só entradas aprovadas afetam o cálculo de prazos."
        actions={manage && <>
          <Button variant="secondary" onClick={() => setModal('sugerir')}>Sugerir datas móveis</Button>
          <Button variant="secondary" onClick={() => setModal('importar')}>Importar CSV</Button>
          <Button onClick={() => setModal('novo')}>Nova entrada</Button>
        </>} />
      <Card className="mb-6">
        <p className="text-sm text-slate-700 dark:text-slate-200">Enquanto o tribunal não tiver uma entrada <strong>"Calendário conferido"</strong> aprovada para o ano, os prazos calculados ficam marcados como <strong>provisórios</strong>.
          Feriados nacionais (incluindo Sexta-feira Santa e 20/11) e o recesso de 20/12 a 20/01 já são aplicados pelo motor. Ao aprovar ou revogar uma entrada, prazos abertos afetados são marcados para recálculo.</p>
      </Card>
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Input label="Ano" type="number" value={year} onChange={(e) => setYear(e.target.value)} />
        <Input label="Tribunal" value={court} onChange={(e) => setCourt(e.target.value.toUpperCase())} placeholder="TJSP" />
        <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Todos" options={['pendente', 'aprovado', 'revogado'].map((v) => ({ value: v, label: v === 'aprovado' ? 'Aprovado' : label(v) }))} />
        {approver && pending.length > 0 && <div className="flex items-end"><Button disabled={!sel.length} onClick={() => act(() => api('/calendar/approve', { body: { ids: sel } }), (x) => `${x.approved} aprovada(s); ${x.deadlinesFlagged} prazo(s) marcados para recálculo`)}>Aprovar selecionadas ({sel.length})</Button></div>}
      </div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            {!r.data.rows.length ? <Empty title="Nenhuma entrada">Cadastre feriados locais e suspensões com a fonte oficial (portaria, resolução, site do tribunal).</Empty> : (
              <Table caption="Entradas do calendário" head={['', 'Período', 'Tipo', 'Abrangência', 'Descrição / fonte', 'Status', '']}>
                {r.data.rows.map((x: any) => (
                  <tr key={x.id}>
                    <td>{approver && x.status === 'pendente' && <input type="checkbox" aria-label={`Selecionar ${x.description}`} checked={sel.includes(x.id)} onChange={(e) => setSel(e.target.checked ? [...sel, x.id] : sel.filter((i) => i !== x.id))} />}</td>
                    <td className="whitespace-nowrap">{fmtIso(x.startDate)}{x.endDate !== x.startDate && <> a {fmtIso(x.endDate)}</>}</td>
                    <td>{label(x.kind)}</td>
                    <td className="text-xs">{label(x.scope)}{x.court ? ` · ${x.court}` : ''}{x.locality ? ` · ${x.locality}` : ''}</td>
                    <td className="max-w-xs text-xs"><span className="block">{x.description}</span><span className="block truncate text-slate-500">{x.source}</span></td>
                    <td><Badge tone={x.status === 'aprovado' ? 'green' : x.status === 'revogado' ? 'neutral' : 'atencao'}>{x.status === 'aprovado' ? 'Aprovado' : label(x.status)}</Badge></td>
                    <td className="whitespace-nowrap text-right">
                      {manage && x.status === 'pendente' && <Button size="sm" variant="ghost" onClick={() => act(() => api(`/calendar/${x.id}`, { method: 'DELETE' }), () => 'Entrada removida')}>Remover</Button>}
                      {approver && x.status === 'aprovado' && <Button size="sm" variant="ghost" onClick={() => setRevoke(x.id)}>Revogar</Button>}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </div>
          <Card title={`Feriados nacionais ${year}`}>
            <ul className="space-y-1 text-sm">{r.data.national.map((h: any) => <li key={h.date} className="flex justify-between gap-2"><span>{h.description}</span><span className="font-mono text-xs">{fmtIso(h.date)}</span></li>)}</ul>
          </Card>
        </div>
      )}
      <EntryModal open={modal === 'novo'} onClose={() => setModal('')} onDone={() => { setModal(''); r.reload(); }} />
      <ImportModal open={modal === 'importar'} onClose={() => setModal('')} onDone={() => { setModal(''); r.reload(); }} />
      <SuggestModal open={modal === 'sugerir'} year={Number(year)} onClose={() => setModal('')} onDone={() => { setModal(''); r.reload(); }} />
      <RevokeModal open={!!revoke} onClose={() => setRevoke(null)} onSave={(reason) => act(() => api(`/calendar/${revoke}/revoke`, { body: { reason } }).finally(() => setRevoke(null)), (x) => `Revogada; ${x.deadlinesFlagged ?? 0} prazo(s) marcados para recálculo`)} />
    </>
  );
}

function EntryModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ scope: 'tribunal', court: '', locality: '', startDate: '', endDate: '', kind: 'feriado', description: '', source: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (k: string) => (e: any) => setV({ ...v, [k]: k === 'court' ? e.target.value.toUpperCase() : e.target.value });
  const submit = async () => {
    try { await api('/calendar', { body: { ...v, endDate: v.endDate || v.startDate, court: v.court || null, locality: v.locality || null } }); toast('Entrada registrada como pendente de aprovação'); onDone(); }
    catch (e) { setErr(fieldErrors(e)); toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Nova entrada do calendário" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit}>Registrar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Tipo" value={v.kind} onChange={set('kind')} options={KINDS.map((k) => ({ value: k, label: label(k) }))} />
        <Select label="Abrangência" value={v.scope} onChange={set('scope')} options={SCOPES.map((k) => ({ value: k, label: label(k) }))} />
        {v.scope !== 'nacional_extra' && <Input label="Tribunal" required value={v.court} onChange={set('court')} placeholder="TJSP" />}
        {v.scope === 'comarca' && <Input label="Comarca" required value={v.locality} onChange={set('locality')} />}
        <Input label="Início" type="date" required value={v.startDate} onChange={set('startDate')} error={err.startDate} />
        <Input label="Fim" type="date" value={v.endDate} onChange={set('endDate')} hint="Vazio = um dia" />
        <div className="sm:col-span-2"><Input label="Descrição" required value={v.description} onChange={set('description')} error={err.description} /></div>
        <div className="sm:col-span-2"><Input label="Fonte oficial" required value={v.source} onChange={set('source')} error={err.source} placeholder="Provimento, portaria ou link do tribunal" /></div>
        {v.kind === 'calendario_conferido' && <p className="text-xs text-slate-600 sm:col-span-2">Use para declarar que todo o calendário do tribunal para o período foi conferido com a fonte oficial. Prazos desse tribunal deixam de ser provisórios.</p>}
      </div>
    </Modal>
  );
}

function ImportModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ scope: 'tribunal', court: '', locality: '', source: '', csv: '' });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: k === 'court' ? e.target.value.toUpperCase() : e.target.value });
  const submit = async () => {
    try { const x = await api('/calendar/import', { body: { ...v, court: v.court || null, locality: v.locality || null } }); toast(`${x.imported} entrada(s) importada(s) como pendentes`); onDone(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Importar CSV" wide footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit}>Importar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Abrangência" value={v.scope} onChange={set('scope')} options={SCOPES.map((k) => ({ value: k, label: label(k) }))} />
        {v.scope !== 'nacional_extra' && <Input label="Tribunal" required value={v.court} onChange={set('court')} />}
        {v.scope === 'comarca' && <Input label="Comarca" required value={v.locality} onChange={set('locality')} />}
        <div className="sm:col-span-2"><Input label="Fonte oficial" required value={v.source} onChange={set('source')} /></div>
        <div className="sm:col-span-2"><Textarea label="Conteúdo (inicio;fim;tipo;descricao)" rows={8} value={v.csv} onChange={set('csv')} placeholder={'2026-03-19;2026-03-19;feriado;Aniversário da cidade\n2026-07-01;2026-07-03;suspensao_prazos;Instabilidade do sistema'}
          hint="Uma linha por entrada. Se alguma linha for inválida, nada é importado." /></div>
      </div>
    </Modal>
  );
}

function SuggestModal({ open, year, onClose, onDone }: { open: boolean; year: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [court, setCourt] = useState('');
  const submit = async () => {
    try { const x = await api('/calendar/suggest', { body: { court, year } }); toast(`${x.created} sugestão(ões) criada(s) como pendentes`); onDone(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open={open} onClose={onClose} title={`Sugerir datas móveis de ${year}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={court.length < 2} onClick={submit}>Sugerir</Button></>}>
      <p className="mb-3 text-sm">Cria entradas pendentes para Carnaval, Quarta-feira de Cinzas, Quinta-feira Santa e Corpus Christi. Confirme no calendário oficial do tribunal antes de aprovar — nem todo tribunal suspende expediente nessas datas.</p>
      <Input label="Tribunal" value={court} onChange={(e) => setCourt(e.target.value.toUpperCase())} />
    </Modal>
  );
}

function RevokeModal({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Revogar entrada aprovada" footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" disabled={reason.trim().length < 3} onClick={() => onSave(reason.trim())}>Revogar</Button></>}>
      <Textarea label="Motivo" required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} hint="Prazos abertos afetados serão marcados para recálculo." />
    </Modal>
  );
}
