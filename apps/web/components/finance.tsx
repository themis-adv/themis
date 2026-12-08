'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { ContactPicker } from './contact-picker';
import { useSession } from './session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, Pagination, Select, Table, Textarea, useApi, useToast } from './ui';
import { api, FIN_STATUS, fmtDate, fmtIso, label, money, parseMoney, todayIso } from '@/lib/api';

export const FIN_TONE: Record<string, 'neutral' | 'atencao' | 'green' | 'critico'> = { previsto: 'neutral', parcial: 'atencao', realizado: 'green', cancelado: 'neutral' };
const NATURES = ['operacional', 'honorario', 'custa', 'adiantamento_cliente', 'reembolso'];
const METHODS = ['pix', 'boleto', 'cartao', 'transferencia', 'dinheiro', 'outro'];
const d10 = (s: string) => fmtIso(s?.slice(0, 10));

export function useSetup() {
  return useApi('/finance/setup');
}

// ---------------- visão geral (15.11) ----------------
export function Overview() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const s = useApi(`/finance/summary?month=${month}`);
  return (
    <div className="space-y-6">
      <Input label="Mês" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      {s.loading ? <Loading /> : s.error ? <ErrorBox error={s.error} /> : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <Card title="Competência (resultado do mês)">
              <dl className="space-y-1 text-sm">
                <Row k="Receita operacional" v={money(s.data.competence.revenue)} />
                <Row k="Despesas do escritório" v={money(s.data.competence.expenses)} />
                <Row k="Resultado" v={money(s.data.competence.result)} strong />
                <Row k="Reembolsos de clientes" v={money(s.data.competence.reimbursements)} muted />
                <Row k="Adiantamentos de clientes" v={money(s.data.competence.advances)} muted />
                <Row k="Custas de clientes" v={money(s.data.competence.clientCosts)} muted />
              </dl>
            </Card>
            <Card title="Caixa realizado">
              <dl className="space-y-1 text-sm">
                <Row k="Entradas" v={money(s.data.cash.in)} /><Row k="Saídas" v={money(s.data.cash.out)} /><Row k="Saldo do mês" v={money(s.data.cash.net)} strong />
                <Row k="Recursos de clientes (adiantamentos/créditos)" v={money(s.data.cash.clientFunds)} muted />
                <Row k="Movimentos conciliados" v={`${s.data.cash.reconciled} de ${s.data.cash.movements}`} muted />
              </dl>
            </Card>
            <Card title="Previsão e inadimplência">
              <dl className="space-y-1 text-sm">
                <Row k="A receber no mês" v={money(s.data.forecast.receivable)} /><Row k="A pagar no mês" v={money(s.data.forecast.payable)} />
                <Row k={`Vencido a receber (${s.data.overdue.count})`} v={money(s.data.overdue.amount)} strong />
              </dl>
            </Card>
          </div>
          <Card title="Por categoria (competência)">
            {!s.data.byCategory.length ? <p className="text-sm text-slate-500">Sem lançamentos no mês.</p> : (
              <Table head={['Categoria', 'Tipo', 'Valor']}>{s.data.byCategory.map((c: any) => <tr key={c.categoryId}><td>{c.name}</td><td>{label(c.type)}</td><td>{money(c.amount)}</td></tr>)}</Table>
            )}
          </Card>
          <ul className="list-disc pl-5 text-xs text-slate-500">{s.data.notes.map((n: string) => <li key={n}>{n}</li>)}</ul>
        </>
      )}
    </div>
  );
}
function Row({ k, v, strong, muted }: { k: string; v: string; strong?: boolean; muted?: boolean }) {
  return <div className={`flex justify-between gap-4 ${strong ? 'font-semibold' : ''} ${muted ? 'text-slate-500' : ''}`}><dt>{k}</dt><dd className="tabular-nums">{v}</dd></div>;
}

// ---------------- lançamentos (15.01–15.03, 15.06) ----------------
export function Entries() {
  const { can } = useSession();
  const [f, setF] = useState({ type: '', status: '', overdue: false, from: '', to: '', q: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const qs = new URLSearchParams({ page: String(page), pageSize: '50', ...Object.fromEntries(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, String(v)])) });
  const r = useApi(`/finance/entries?${qs}`);
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }); setPage(1); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select label="Tipo" value={f.type} onChange={(e) => set({ type: e.target.value })} placeholder="Todos" options={[{ value: 'receita', label: 'A receber' }, { value: 'despesa', label: 'A pagar' }]} />
        <Select label="Situação" value={f.status} onChange={(e) => set({ status: e.target.value })} placeholder="Todas" options={Object.entries(FIN_STATUS).map(([value, l]) => ({ value, label: l }))} />
        <Input label="Vencimento de" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
        <Input label="até" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        <Input label="Buscar" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        <Checkbox label="Só vencidos" checked={f.overdue} onChange={(e) => set({ overdue: e.target.checked })} />
        {can('financeiro', 'create') && <Button onClick={() => setOpen(true)}>Novo lançamento</Button>}
        {can('financeiro', 'export') && <a className="rounded-lg border border-slate-300 px-3 py-2 text-sm" href={`/api/finance/export.csv?from=${f.from || `${todayIso().slice(0, 4)}-01-01`}&to=${f.to || `${todayIso().slice(0, 4)}-12-31`}`}>Exportar CSV</a>}
      </div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhum lançamento" /> : (
        <>
          <Table head={['Vencimento', 'Descrição', 'Cliente', 'Categoria', 'Valor', 'Saldo', 'Situação']}>{r.data.rows.map((e: any) => (
            <tr key={e.id}>
              <td>{d10(e.dueDate)}</td>
              <td><Link className="font-medium text-action hover:underline" href={`/financeiro/lancamentos/${e.id}`}>{e.description}</Link><div className="text-xs text-slate-500">{label(e.type)} · {label(e.nature)}</div></td>
              <td>{e.contactName ?? '—'}</td><td>{e.category?.name ?? '—'}</td>
              <td className={`tabular-nums ${e.type === 'despesa' ? 'text-critical' : ''}`}>{e.type === 'despesa' ? '−' : ''}{money(e.amount)}</td>
              <td className="tabular-nums">{money(e.remaining)}</td>
              <td className="space-x-1"><Badge tone={FIN_TONE[e.status]}>{FIN_STATUS[e.status]}</Badge>{e.overdue && <Badge tone="critico">Vencido</Badge>}{e.charge && <Badge tone="blue">Cobrança {label(e.charge.status)}</Badge>}</td>
            </tr>
          ))}</Table>
          <p className="text-sm text-slate-600">Total filtrado: <strong>{money(r.data.sum)}</strong></p>
          <Pagination page={page} pageSize={50} total={r.data.total} onPage={setPage} />
        </>
      )}
      {open && <EntryModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); r.reload(); }} />}
    </div>
  );
}

function EntryModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const setup = useSetup();
  const toast = useToast();
  const [f, setF] = useState({ type: 'receita', nature: 'honorario', expenseClass: '', description: '', contactId: '', categoryId: '', accountId: '', costCenterId: '', competence: todayIso().slice(0, 7), dueDate: todayIso(), amount: '', installments: '1' });
  const [busy, setBusy] = useState(false);
  const cats = (setup.data?.categories ?? []).filter((c: any) => c.active && c.type === f.type);
  const save = async () => {
    const amount = parseMoney(f.amount);
    if (!amount) { toast('Valor inválido (ex.: 1.234,56)', 'erro'); return; }
    setBusy(true);
    try {
      await api('/finance/entries', { body: { type: f.type, nature: f.nature, expenseClass: f.nature === 'custa' ? f.expenseClass || 'custo_proprio' : null, description: f.description, contactId: f.contactId || null, categoryId: f.categoryId, accountId: f.accountId || null, costCenterId: f.costCenterId || null, competence: f.competence, dueDate: f.dueDate, amount, installments: Number(f.installments) || 1 } });
      toast('Lançamento criado'); onDone();
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open wide onClose={onClose} title="Novo lançamento" footer={<Button loading={busy} onClick={save} disabled={!f.categoryId || f.description.trim().length < 2}>Salvar</Button>}>
      {setup.loading ? <Loading /> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Tipo" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, categoryId: '', nature: e.target.value === 'receita' ? 'honorario' : 'operacional' })} options={[{ value: 'receita', label: 'A receber (receita)' }, { value: 'despesa', label: 'A pagar (despesa)' }]} />
          <Select label="Natureza" value={f.nature} onChange={(e) => setF({ ...f, nature: e.target.value })} options={NATURES.filter((n) => (f.type === 'receita' ? n !== 'custa' : !['honorario', 'adiantamento_cliente', 'reembolso'].includes(n))).map((n) => ({ value: n, label: label(n) }))}
            hint={f.nature === 'adiantamento_cliente' ? 'Dinheiro do cliente: não entra como receita do escritório.' : undefined} />
          {f.nature === 'custa' && <Select label="Quem arca" value={f.expenseClass} onChange={(e) => setF({ ...f, expenseClass: e.target.value })} placeholder="Escritório" options={['custo_proprio', 'reembolsavel', 'adiantado_cliente'].map((n) => ({ value: n, label: label(n) }))} />}
          <Input label="Descrição" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <Select label="Categoria" required value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })} placeholder="Escolha" options={cats.map((c: any) => ({ value: c.id, label: c.name }))} />
          <ContactPicker label="Cliente / fornecedor" value={f.contactId} onChange={(id) => setF({ ...f, contactId: id })} />
          <Select label="Conta" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} placeholder="—" options={(setup.data?.accounts ?? []).filter((x: any) => x.active).map((x: any) => ({ value: x.id, label: x.name }))} />
          <Select label="Centro de custo" value={f.costCenterId} onChange={(e) => setF({ ...f, costCenterId: e.target.value })} placeholder="—" options={(setup.data?.centers ?? []).filter((x: any) => x.active).map((x: any) => ({ value: x.id, label: x.name }))} />
          <Input label="Competência" type="month" value={f.competence} onChange={(e) => setF({ ...f, competence: e.target.value })} />
          <Input label="Vencimento (1ª parcela)" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
          <Input label="Valor total (R$)" required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="1.234,56" />
          <Input label="Parcelas" type="number" min={1} max={120} value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value })} hint="Diferença de centavos fica na última parcela." />
        </div>
      )}
    </Modal>
  );
}

// ---------------- honorários (15.03) ----------------
export function Fees() {
  const { can } = useSession();
  const r = useApi<any[]>('/finance/fees');
  const [open, setOpen] = useState(false);
  const [success, setSuccess] = useState<any>(null);
  return (
    <div className="space-y-4">
      {can('financeiro', 'create') && <Button onClick={() => setOpen(true)}>Novo acordo de honorários</Button>}
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data?.length ? <Empty title="Nenhum acordo de honorários">Acordos também são criados a partir de contratos assinados.</Empty> : (
        <Table head={['Cliente', 'Descrição', 'Modalidade', 'Valores', 'Êxito', '']}>{r.data.map((x) => (
          <tr key={x.id}>
            <td>{x.contactName}</td><td>{x.description}{x.contractId && <div><Link className="text-xs text-action hover:underline" href={`/contratos/${x.contractId}`}>contrato</Link></div>}</td><td>{label(x.modality)}</td>
            <td className="text-sm">{x.totalAmount ? money(x.totalAmount) : ''}{x.installments ? ` em ${x.installments}x` : ''}{x.hourlyRate ? ` ${money(x.hourlyRate)}/h` : ''}</td>
            <td>{x.successPercent ? <>{x.successPercent}% — {x.successTrigger}<div><Badge tone={x.successStatus === 'aguardando' ? 'atencao' : 'green'}>{x.successStatus === 'aguardando' ? 'Aguardando evento' : 'Confirmado e lançado'}</Badge></div></> : '—'}</td>
            <td>{x.successStatus === 'aguardando' && can('financeiro', 'approve') && <Button size="sm" onClick={() => setSuccess(x)}>Confirmar êxito</Button>}</td>
          </tr>
        ))}</Table>
      )}
      {open && <FeeModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); r.reload(); }} />}
      {success && <SuccessModal fee={success} onClose={() => setSuccess(null)} onDone={() => { setSuccess(null); r.reload(); }} />}
    </div>
  );
}

function FeeModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ contactId: '', modality: 'fixo', description: '', totalAmount: '', installments: '1', firstDueDate: todayIso(), successPercent: '', successTrigger: '', hourlyRate: '', generate: true });
  const save = async () => {
    const m = (v: string) => (v ? parseMoney(v) : null);
    try {
      await api('/finance/fees', { body: { contactId: f.contactId, modality: f.modality, description: f.description, totalAmount: m(f.totalAmount), installments: Number(f.installments) || null, firstDueDate: f.firstDueDate || null, successPercent: f.successPercent.replace(',', '.') || null, successTrigger: f.successTrigger || null, hourlyRate: m(f.hourlyRate), generate: f.generate } });
      toast('Acordo criado'); onDone();
    } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const fixed = ['fixo', 'parcelado', 'misto'].includes(f.modality);
  return (
    <Modal open onClose={onClose} title="Acordo de honorários" footer={<Button onClick={save} disabled={!f.contactId}>Salvar</Button>}>
      <div className="space-y-3">
        <ContactPicker label="Cliente" required value={f.contactId} onChange={(id) => setF({ ...f, contactId: id })} />
        <Input label="Descrição" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <Select label="Modalidade" value={f.modality} onChange={(e) => setF({ ...f, modality: e.target.value })} options={['fixo', 'parcelado', 'exito', 'hora', 'misto'].map((k) => ({ value: k, label: label(k) }))} />
        {fixed && <><Input label="Valor (R$)" inputMode="decimal" value={f.totalAmount} onChange={(e) => setF({ ...f, totalAmount: e.target.value })} /><Input label="Parcelas" type="number" value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value })} /><Input label="1º vencimento" type="date" value={f.firstDueDate} onChange={(e) => setF({ ...f, firstDueDate: e.target.value })} /></>}
        {['exito', 'misto'].includes(f.modality) && <><Input label="Percentual de êxito" value={f.successPercent} onChange={(e) => setF({ ...f, successPercent: e.target.value })} /><Input label="Evento que gera o direito" value={f.successTrigger} onChange={(e) => setF({ ...f, successTrigger: e.target.value })} /></>}
        {f.modality === 'hora' && <Input label="Valor da hora (R$)" value={f.hourlyRate} onChange={(e) => setF({ ...f, hourlyRate: e.target.value })} />}
        {fixed && <Checkbox label="Lançar as parcelas a receber agora" checked={f.generate} onChange={(e) => setF({ ...f, generate: e.target.checked })} />}
      </div>
    </Modal>
  );
}

function SuccessModal({ fee, onClose, onDone }: { fee: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ baseAmount: '', evidence: '', dueDate: todayIso() });
  const base = parseMoney(f.baseAmount);
  const save = async () => {
    try { const r = await api(`/finance/fees/${fee.id}/success`, { body: { ...f, baseAmount: base } }); toast(`Êxito confirmado: ${money(r.amount)} lançado a receber`); onDone(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open onClose={onClose} title="Confirmar evento de êxito" footer={<Button onClick={save} disabled={!base || f.evidence.trim().length < 2}>Confirmar e lançar</Button>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{fee.description}: {fee.successPercent}% sobre o valor-base, após “{fee.successTrigger}”.</p>
        <Input label="Valor-base (R$)" inputMode="decimal" value={f.baseAmount} onChange={(e) => setF({ ...f, baseAmount: e.target.value })} hint={base ? `Honorário: ${money(((Number(base) * Number(fee.successPercent)) / 100).toFixed(2))}` : undefined} />
        <Textarea label="Comprovação do evento" rows={2} value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} hint="Ex.: certidão de trânsito em julgado juntada em 10/03." />
        <Input label="Vencimento" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
      </div>
    </Modal>
  );
}

// ---------------- faturas (15.05) ----------------
export function Invoices() {
  const { can } = useSession();
  const r = useApi<any[]>('/finance/invoices');
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const act = async (id: string, action: string, body: object = {}) => {
    try { await api(`/finance/invoices/${id}/${action}`, { body }); toast(action === 'issue' ? 'Fatura emitida: conta a receber criada' : 'Fatura cancelada'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <div className="space-y-4">
      {can('financeiro', 'create') && <Button onClick={() => setOpen(true)}>Nova fatura</Button>}
      <p className="text-xs text-slate-500">Fatura é um demonstrativo de cobrança. Não é nota fiscal.</p>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data?.length ? <Empty title="Nenhuma fatura" /> : (
        <Table head={['Nº', 'Cliente', 'Vencimento', 'Total', 'Situação', '']}>{r.data.map((x) => (
          <tr key={x.id}>
            <td>{x.number}</td><td>{x.contactName}</td><td>{d10(x.dueDate)}</td><td className="tabular-nums">{money(x.total)}</td><td><Badge tone={x.status === 'rascunho' ? 'neutral' : x.status === 'cancelada' ? 'critico' : 'green'}>{label(x.status)}</Badge></td>
            <td className="space-x-2 whitespace-nowrap text-sm">
              <a className="text-action hover:underline" href={`/api/finance/invoices/${x.id}/pdf`}>PDF</a>
              {x.entryId && <Link className="text-action hover:underline" href={`/financeiro/lancamentos/${x.entryId}`}>Recebimento</Link>}
              {x.status === 'rascunho' && can('financeiro', 'approve') && <Button size="sm" onClick={() => act(x.id, 'issue')}>Emitir</Button>}
              {x.status !== 'cancelada' && can('financeiro', 'approve') && <Button size="sm" variant="ghost" onClick={() => { const reason = prompt('Motivo do cancelamento'); if (reason && reason.trim().length >= 2) act(x.id, 'cancel', { reason }); }}>Cancelar</Button>}
            </td>
          </tr>
        ))}</Table>
      )}
      {open && <InvoiceModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); r.reload(); }} />}
    </div>
  );
}

function InvoiceModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [contactId, setContactId] = useState('');
  const hours = useApi(contactId ? `/timesheet?invoiceable=true&contactId=${contactId}` : null, [contactId]);
  const exps = useApi(contactId ? `/finance/entries?contactId=${contactId}&reimbursable=true&pageSize=100` : null, [contactId]);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [items, setItems] = useState<{ description: string; quantity: string; unitPrice: string }[]>([]);
  const [f, setF] = useState({ dueDate: todayIso(), discount: '', irrf: false, iss: '', notes: '' });
  const save = async () => {
    const taxes = [...(f.irrf ? [{ name: 'IRRF', rate: '1.5', withheld: true }] : []), ...(f.iss ? [{ name: 'ISS', rate: f.iss.replace(',', '.'), withheld: false }] : [])];
    try {
      await api('/finance/invoices', { body: {
        contactId, dueDate: f.dueDate, timeEntryIds: (hours.data?.rows ?? []).filter((h: any) => sel[h.id]).map((h: any) => h.id), expenseIds: (exps.data?.rows ?? []).filter((e: any) => sel[e.id]).map((e: any) => e.id),
        items: items.filter((i) => i.description.trim()).map((i) => ({ ...i, unitPrice: parseMoney(i.unitPrice) ?? '0' })), discount: f.discount ? parseMoney(f.discount) ?? undefined : undefined, taxes, notes: f.notes || null,
      } });
      toast('Fatura criada como rascunho'); onDone();
    } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open wide onClose={onClose} title="Nova fatura" footer={<Button onClick={save} disabled={!contactId}>Criar rascunho</Button>}>
      <div className="space-y-4">
        <ContactPicker label="Cliente" required value={contactId} onChange={setContactId} />
        {contactId && (
          <>
            <fieldset><legend className="text-sm font-medium">Horas aprovadas e não faturadas</legend>
              {hours.loading ? <Loading /> : !hours.data?.rows?.length ? <p className="text-sm text-slate-500">Nenhuma.</p> : hours.data.rows.map((h: any) => (
                <Checkbox key={h.id} label={`${fmtDate(h.startedAt)} — ${h.description} — ${(h.minutes / 60).toFixed(2)} h × ${money(h.rate)}`} checked={!!sel[h.id]} onChange={(e) => setSel({ ...sel, [h.id]: e.target.checked })} />
              ))}
            </fieldset>
            <fieldset><legend className="text-sm font-medium">Custas reembolsáveis pendentes</legend>
              {exps.loading ? <Loading /> : !(exps.data?.rows ?? []).filter((e: any) => e.reimburseStatus === 'pendente' && e.expenseClass === 'reembolsavel').length ? <p className="text-sm text-slate-500">Nenhuma.</p> : exps.data.rows.filter((e: any) => e.reimburseStatus === 'pendente' && e.expenseClass === 'reembolsavel').map((e: any) => (
                <Checkbox key={e.id} label={`${e.description} — ${money(e.amount)}`} checked={!!sel[e.id]} onChange={(ev) => setSel({ ...sel, [e.id]: ev.target.checked })} />
              ))}
            </fieldset>
            <fieldset className="space-y-2"><legend className="text-sm font-medium">Outros itens</legend>
              {items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_100px_140px] gap-2">
                  <Input label="Descrição" value={it.description} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                  <Input label="Qtd." value={it.quantity} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                  <Input label="Valor unit. (R$)" value={it.unitPrice} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value } : x)))} />
                </div>
              ))}
              <Button size="sm" variant="secondary" onClick={() => setItems([...items, { description: '', quantity: '1', unitPrice: '' }])}>+ Item</Button>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Vencimento" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
              <Input label="Desconto (R$)" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} />
              <Input label="ISS (%) — informativo" value={f.iss} onChange={(e) => setF({ ...f, iss: e.target.value })} />
            </div>
            <Checkbox label="Reter IRRF de 1,5% (tomador pessoa jurídica)" checked={f.irrf} onChange={(e) => setF({ ...f, irrf: e.target.checked })} />
            <p className="text-xs text-slate-500">Alíquotas são parâmetros do escritório; confirme com a contabilidade.</p>
            <Textarea label="Observações" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------- conciliação (15.11) ----------------
export function Reconciliation() {
  const setup = useSetup();
  const [acc, setAcc] = useState('');
  const [status, setStatus] = useState('pendente');
  const st = useApi(acc ? `/finance/accounts/${acc}/statement?status=${status}` : null, [acc, status]);
  const ref = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const accounts = (setup.data?.accounts ?? []).filter((a: any) => a.active);
  const upload = async (f: File) => {
    const form = new FormData();
    form.append('file', f);
    try { const r = await api(`/finance/accounts/${acc}/statements`, { form }); toast(`${r.imported} linha(s) importada(s)${r.duplicates ? `, ${r.duplicates} já existiam` : ''}`); st.reload(); } catch (e) { toast((e as Error).message, 'erro'); } finally { if (ref.current) ref.current.value = ''; }
  };
  const act = async (lineId: string, action: string, body: object) => {
    try { await api(`/finance/statement-lines/${lineId}/${action}`, { body }); toast('Registrado'); st.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select label="Conta" value={acc} onChange={(e) => setAcc(e.target.value)} placeholder="Escolha" options={accounts.map((a: any) => ({ value: a.id, label: a.name }))} />
        <Select label="Linhas" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: 'pendente', label: 'Pendentes' }, { value: 'conciliado', label: 'Conciliadas' }, { value: 'ignorado', label: 'Ignoradas' }]} />
        {acc && <><input ref={ref} type="file" accept=".ofx,.csv,.txt" className="sr-only" id="stmt" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /><Button variant="secondary" onClick={() => ref.current?.click()}>Importar extrato (OFX ou CSV)</Button></>}
      </div>
      {!accounts.length && <p className="text-sm text-slate-500">Cadastre uma conta em Configuração.</p>}
      {acc && (st.loading ? <Loading /> : st.error ? <ErrorBox error={st.error} /> : !st.data.lines.length ? <Empty title="Nenhuma linha" /> : (
        <Table head={['Data', 'Descrição', 'Valor', 'Sugestões / ação']}>{st.data.lines.map((l: any) => (
          <tr key={l.id}>
            <td>{d10(l.date)}</td><td>{l.description}</td><td className={`tabular-nums ${Number(l.amount) < 0 ? 'text-critical' : ''}`}>{money(l.amount)}</td>
            <td className="space-y-1 text-sm">
              {l.status === 'pendente' ? (
                <>
                  {(st.data.suggestions[l.id] ?? []).map((s: any) => (
                    <div key={s.id} className="flex items-center gap-2"><span>{s.kind === 'movimento' ? 'Pagamento registrado' : 'Lançamento em aberto'}: {s.description} ({d10(s.occurredAt ?? s.dueDate)})</span>
                      <Button size="sm" onClick={() => act(l.id, 'reconcile', s.kind === 'movimento' ? { movementId: s.id } : { entryId: s.id })}>{s.kind === 'movimento' ? 'Conciliar' : 'Baixar e conciliar'}</Button></div>
                  ))}
                  {!(st.data.suggestions[l.id] ?? []).length && <span className="text-slate-500">Sem correspondência automática.</span>}
                  <Button size="sm" variant="ghost" onClick={() => { const note = prompt('Por que ignorar esta linha?'); if (note && note.trim().length >= 2) act(l.id, 'ignore', { note }); }}>Ignorar</Button>
                </>
              ) : (
                <span>{label(l.status)} {l.note && `— ${l.note}`} <Button size="sm" variant="ghost" onClick={() => { const reason = prompt('Motivo para desfazer'); if (reason && reason.trim().length >= 2) act(l.id, 'undo', { reason }); }}>Desfazer</Button></span>
              )}
            </td>
          </tr>
        ))}</Table>
      ))}
      <p className="text-xs text-slate-500">Conciliar, ignorar e desfazer ficam registrados na auditoria. Valores diferentes não são conciliados: ajuste o lançamento antes.</p>
    </div>
  );
}

// ---------------- régua de cobrança (15.09) ----------------
export function Dunning() {
  const r = useApi<any[]>('/finance/dunning-rules');
  const toast = useToast();
  const [edit, setEdit] = useState<any>(null);
  const blank = { name: 'Lembrete padrão', offsets: '-3, 0, 5', subject: 'Lembrete de pagamento — {descricao}', body: 'Olá {cliente.nome},\n\nlembramos que o valor de {valor}, referente a {descricao}, vence em {vencimento}.\n\nPagamento: {link}\n\n{escritorio.nome}', minIntervalDays: 3, maxPerEntry: 3, active: true };
  const save = async () => {
    const offsets = String(edit.offsets).split(',').map((x: string) => Number(x.trim())).filter((x: number) => Number.isInteger(x));
    try { await api(edit.id ? `/finance/dunning-rules/${edit.id}` : '/finance/dunning-rules', { method: edit.id ? 'PUT' : 'POST', body: { name: edit.name, offsets, subject: edit.subject, body: edit.body, minIntervalDays: Number(edit.minIntervalDays), maxPerEntry: Number(edit.maxPerEntry), active: edit.active } }); toast('Régua salva'); setEdit(null); r.reload(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <div className="space-y-4">
      <Button onClick={() => setEdit(blank)}>Nova régua</Button>
      {r.loading ? <Loading /> : !r.data?.length ? <Empty title="Nenhuma régua">Sem régua, nenhum lembrete é enviado.</Empty> : (
        <Table head={['Régua', 'Dias em relação ao vencimento', 'Limites', 'Situação', '']}>{r.data.map((x) => (
          <tr key={x.id}><td>{x.name}</td><td>{x.offsets.map((o: number) => (o < 0 ? `${-o} antes` : o === 0 ? 'no dia' : `${o} depois`)).join(', ')}</td><td>mín. {x.minIntervalDays} dia(s) entre envios · máx. {x.maxPerEntry} por conta</td><td>{x.active ? 'Ativa' : 'Pausada'}</td>
            <td><Button size="sm" variant="secondary" onClick={() => setEdit({ ...x, offsets: x.offsets.join(', ') })}>Editar</Button></td></tr>
        ))}</Table>
      )}
      <p className="text-xs text-slate-500">Envios diários às 9h (com o agendador ativo). Clientes que pediram para não receber lembretes são respeitados; cada envio, falha ou omissão fica registrado no lançamento.</p>
      {edit && (
        <Modal open wide onClose={() => setEdit(null)} title="Régua de cobrança" footer={<Button onClick={save}>Salvar</Button>}>
          <div className="space-y-3">
            <Input label="Nome" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <Input label="Marcos (dias; negativo = antes do vencimento)" value={edit.offsets} onChange={(e) => setEdit({ ...edit, offsets: e.target.value })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Intervalo mínimo entre envios (dias)" type="number" min={1} value={edit.minIntervalDays} onChange={(e) => setEdit({ ...edit, minIntervalDays: e.target.value })} />
              <Input label="Máximo de lembretes por conta" type="number" min={1} max={10} value={edit.maxPerEntry} onChange={(e) => setEdit({ ...edit, maxPerEntry: e.target.value })} />
            </div>
            <Input label="Assunto" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} />
            <Textarea label="Mensagem" rows={6} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} hint="Variáveis: {cliente.nome} {valor} {vencimento} {descricao} {link} {escritorio.nome}" />
            <Checkbox label="Ativa" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------- configuração (15.01) ----------------
export function Settings() {
  const s = useSetup();
  const toast = useToast();
  const [acc, setAcc] = useState({ name: '', kind: 'banco', bank: '' });
  const [cat, setCat] = useState({ name: '', type: 'despesa' });
  const [center, setCenter] = useState('');
  const call = async (path: string, body: object | undefined, msg: string, method?: string) => {
    try { await api(path, { method, body }); toast(msg); s.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  if (s.loading) return <Loading />;
  if (s.error) return <ErrorBox error={s.error} />;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Contas">
        <ul className="mb-3 space-y-1 text-sm">{s.data.accounts.map((a: any) => <li key={a.id} className="flex justify-between">{a.name} · {label(a.kind)}{!a.active && ' (inativa)'}<button className="text-xs text-action" onClick={() => call(`/finance/accounts/${a.id}`, { active: !a.active }, 'Atualizado', 'PATCH')}>{a.active ? 'Desativar' : 'Reativar'}</button></li>)}</ul>
        <div className="flex flex-wrap items-end gap-2"><Input label="Nome" value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} /><Select label="Tipo" value={acc.kind} onChange={(e) => setAcc({ ...acc, kind: e.target.value })} options={['banco', 'caixa', 'provedor'].map((k) => ({ value: k, label: label(k) }))} />
          <Button size="sm" disabled={acc.name.trim().length < 2} onClick={() => call('/finance/accounts', { name: acc.name, kind: acc.kind }, 'Conta criada').then(() => setAcc({ name: '', kind: 'banco', bank: '' }))}>Adicionar</Button></div>
      </Card>
      <Card title="Centros de custo">
        <ul className="mb-3 space-y-1 text-sm">{s.data.centers.map((c: any) => <li key={c.id}>{c.name}{!c.active && ' (inativo)'}</li>)}</ul>
        <div className="flex items-end gap-2"><Input label="Nome" value={center} onChange={(e) => setCenter(e.target.value)} /><Button size="sm" disabled={center.trim().length < 2} onClick={() => call('/finance/centers', { name: center }, 'Centro criado').then(() => setCenter(''))}>Adicionar</Button></div>
      </Card>
      <Card title="Categorias" className="lg:col-span-2">
        <Table head={['Categoria', 'Tipo', 'Versão', 'Lançamentos', '']}>{s.data.categories.map((c: any) => (
          <tr key={c.id} className={c.active ? '' : 'text-slate-400'}>
            <td>{c.name}</td><td>{label(c.type)}</td><td>v{c.version}{!c.active && ' (substituída/inativa)'}</td><td>{c.entries}</td>
            <td className="space-x-2 text-xs">{c.active && <button className="text-action" onClick={() => { const name = prompt('Novo nome (cria nova versão; lançamentos antigos mantêm a versão anterior)', c.name); if (name && name.trim().length >= 2) call(`/finance/categories/${c.id}/revise`, { name }, 'Nova versão criada'); }}>Revisar</button>}
              {c.active && <button className="text-action" onClick={() => call(`/finance/categories/${c.id}/deactivate`, {}, 'Desativada')}>Desativar</button>}
              {c.entries === 0 && <button className="text-critical" onClick={() => call(`/finance/categories/${c.id}`, undefined, 'Excluída', 'DELETE')}>Excluir</button>}</td>
          </tr>
        ))}</Table>
        <div className="mt-3 flex items-end gap-2"><Input label="Nova categoria" value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} /><Select label="Tipo" value={cat.type} onChange={(e) => setCat({ ...cat, type: e.target.value })} options={[{ value: 'receita', label: 'Receita' }, { value: 'despesa', label: 'Despesa' }]} />
          <Button size="sm" disabled={cat.name.trim().length < 2} onClick={() => call('/finance/categories', cat, 'Categoria criada').then(() => setCat({ name: '', type: 'despesa' }))}>Adicionar</Button></div>
        <p className="mt-2 text-xs text-slate-500">Categoria com lançamentos não pode ser excluída: desative ou revise (nova versão).</p>
      </Card>
    </div>
  );
}

export { METHODS };
