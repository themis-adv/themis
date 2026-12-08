'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { FIN_TONE, METHODS } from '@/components/finance';
import { Badge, Button, Card, ErrorBox, Input, KV, Loading, Modal, PageHeader, Select, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, ApiError, FIN_STATUS, fmtDate, fmtIso, label, money, parseMoney, todayIso } from '@/lib/api';

const CHARGE_TONE: Record<string, 'neutral' | 'atencao' | 'green' | 'critico'> = { criando: 'neutral', pendente: 'atencao', vencida: 'critico', recebida: 'green', estornada: 'neutral', cancelada: 'neutral', erro: 'critico' };

export default function EntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const r = useApi(`/finance/entries/${id}`);
  const toast = useToast();
  const [modal, setModal] = useState<null | 'settle' | 'charge'>(null);
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const e = r.data;
  const open = ['previsto', 'parcial'].includes(e.status);
  const active = e.charges.find((c: any) => ['criando', 'pendente', 'vencida'].includes(c.status));
  const ask = (msg: string) => { const v = prompt(msg); return v && v.trim().length >= 2 ? v : null; };
  const post = async (path: string, body: object, msg: string) => {
    try { await api(path, { body }); toast(msg); r.reload(); } catch (err) { toast(err instanceof ApiError && err.status === 503 ? 'Conecte a conta Asaas em Configurações › Integrações' : (err as Error).message, 'erro'); }
  };
  return (
    <>
      <PageHeader back={{ href: '/financeiro?tab=lancamentos', label: 'Financeiro' }} title={e.description}
        subtitle={<span className="space-x-2"><Badge tone={FIN_TONE[e.status]}>{FIN_STATUS[e.status]}</Badge> <span>{label(e.type)} · {label(e.nature)}{e.expenseClass ? ` · ${label(e.expenseClass)}` : ''}</span></span>}
        actions={<div className="flex flex-wrap gap-2">
          {open && e.canSettle && !active && <Button onClick={() => setModal('settle')}>Registrar pagamento</Button>}
          {open && e.type === 'receita' && !active && e.canSettle && <Button variant="secondary" onClick={() => setModal('charge')}>Emitir cobrança (Asaas)</Button>}
          {e.status === 'previsto' && !active && <Button variant="ghost" onClick={() => { const reason = ask('Motivo do cancelamento'); if (reason) post(`/finance/entries/${id}/cancel`, { reason }, 'Lançamento cancelado'); }}>Cancelar lançamento</Button>}
        </div>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card title="Valores">
            <KV items={[['Valor', money(e.amount)], ['Pago', money(e.paid)], ['Saldo', money(e.remaining)], ['Vencimento', fmtIso(e.dueDate.slice(0, 10))], ['Competência', e.competence.slice(0, 7).split('-').reverse().join('/')],
              ['Parcela', e.installment ? `${e.installment} de ${e.installments}` : '—'], ['Origem', e.origin ?? 'manual']]} />
            {e.group?.length > 1 && <p className="mt-3 text-sm">Outras parcelas: {e.group.map((g: any) => <Link key={g.id} className="mr-2 text-action hover:underline" href={`/financeiro/lancamentos/${g.id}`}>{g.installment}/{g.installments} ({FIN_STATUS[g.status]})</Link>)}</p>}
          </Card>
          <Card title="Movimentos">
            {!e.movements.length ? <p className="text-sm text-slate-500">Nenhum pagamento registrado.</p> : (
              <Table head={['Data', 'Tipo', 'Valor', 'Forma', 'Origem', 'Conciliado', '']}>{e.movements.map((m: any) => (
                <tr key={m.id}>
                  <td>{fmtIso(m.occurredAt.slice(0, 10))}</td><td>{label(m.kind)}</td><td className="tabular-nums">{m.kind === 'estorno' ? '−' : ''}{money(m.amount)}</td><td>{label(m.method)}</td>
                  <td>{m.source === 'asaas' ? 'Asaas (confirmado)' : 'Manual'}{m.note && <div className="text-xs text-slate-500">{m.note}</div>}</td><td>{m.reconciledAt ? fmtDate(m.reconciledAt) : '—'}</td>
                  <td>{m.kind === 'pagamento' && m.source === 'manual' && e.canSettle && !e.movements.some((x: any) => x.reversesId === m.id) && <Button size="sm" variant="ghost" onClick={() => { const reason = ask('Motivo do estorno'); if (reason) post(`/finance/movements/${m.id}/reverse`, { reason }, 'Estorno registrado'); }}>Estornar</Button>}</td>
                </tr>
              ))}</Table>
            )}
            <p className="mt-2 text-xs text-slate-500">Movimentos não são editados nem apagados: correções viram estorno. Pagamento a maior vira crédito do cliente.</p>
          </Card>
          {e.charges.length > 0 && (
            <Card title="Cobranças no Asaas">
              {e.charges.map((c: any) => (
                <div key={c.id} className="mb-3 rounded border border-slate-200 p-3 text-sm dark:border-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><Badge tone={CHARGE_TONE[c.status]}>{label(c.status)}</Badge> {label(c.method)} · {money(c.amount)} · vence {fmtIso(c.dueDate.slice(0, 10))} {c.providerStatus && <span className="text-xs text-slate-500">({c.providerStatus})</span>}</span>
                    <span className="space-x-2">
                      {c.externalId && <Button size="sm" variant="secondary" onClick={() => post(`/finance/charges/${c.id}/refresh`, {}, 'Situação atualizada pelo provedor')}>Consultar</Button>}
                      {['pendente', 'vencida'].includes(c.status) && e.canSettle && <Button size="sm" variant="danger" onClick={() => { const reason = ask('Motivo do cancelamento'); if (reason) post(`/finance/charges/${c.id}/cancel`, { reason }, 'Cobrança cancelada no Asaas'); }}>Cancelar</Button>}
                      {c.status === 'recebida' && e.canSettle && <Button size="sm" variant="ghost" onClick={() => { const reason = ask('Motivo do estorno (será pedido ao Asaas)'); if (reason) post(`/finance/charges/${c.id}/refund`, { reason }, 'Estorno solicitado; será registrado quando o Asaas concluir'); }}>Estornar</Button>}
                    </span>
                  </div>
                  {c.invoiceUrl && <p className="mt-1"><a className="text-action hover:underline" href={c.invoiceUrl} target="_blank" rel="noreferrer noopener">Página de pagamento</a>{c.bankSlipUrl && <> · <a className="text-action hover:underline" href={c.bankSlipUrl} target="_blank" rel="noreferrer noopener">Boleto</a></>}</p>}
                  {c.pixPayload && <Textarea label="Pix copia e cola" readOnly rows={2} value={c.pixPayload} onFocus={(ev) => ev.currentTarget.select()} />}
                  {c.error && <p className="text-xs text-critical">{c.error}</p>}
                </div>
              ))}
            </Card>
          )}
          {e.sends?.length > 0 && (
            <Card title="Lembretes de cobrança">
              <Table head={['Data', 'Marco', 'Destinatário', 'Resultado']}>{e.sends.map((s: any) => <tr key={s.id}><td>{fmtDate(s.sentAt, true)}</td><td>{s.offset < 0 ? `${-s.offset} dia(s) antes` : s.offset === 0 ? 'No vencimento' : `${s.offset} dia(s) depois`}</td><td>{s.recipient ?? '—'}</td><td>{label(s.status)}{s.reason && ` — ${s.reason}`}</td></tr>)}</Table>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          <Card title="Vínculos">
            <KV items={[['Cliente', e.contact ? <Link className="text-action hover:underline" href={`/contatos/${e.contact.id}`}>{e.contact.name}</Link> : '—'], ['Categoria', e.category ? `${e.category.name} (v${e.category.version})` : '—'], ['Conta', e.account?.name ?? '—'], ['Centro de custo', e.center?.name ?? '—'],
              ['Contrato', e.contractId ? <Link className="text-action hover:underline" href={`/contratos/${e.contractId}`}>abrir</Link> : '—'], ['Lembretes', e.contact?.billingOptOut ? 'Cliente optou por não receber' : 'Permitidos']]} />
          </Card>
          <Card title="Comprovantes"><Attachments type="fin_entry" id={id} canUpload={e.status !== 'cancelado'} /></Card>
          {e.cancelReason && <Card title="Cancelamento"><p className="text-sm">{e.cancelReason}</p></Card>}
        </div>
      </div>
      {modal === 'settle' && <SettleModal e={e} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />}
      {modal === 'charge' && <ChargeModal e={e} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />}
    </>
  );
}

function SettleModal({ e, onClose, onDone }: { e: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ amount: e.remaining.replace('.', ','), occurredAt: todayIso(), method: 'pix', note: '' });
  const save = async () => {
    const amount = parseMoney(f.amount);
    if (!amount) { toast('Valor inválido', 'erro'); return; }
    try { const r = await api(`/finance/entries/${e.id}/settle`, { body: { ...f, amount, note: f.note || null } }); toast(r.credit ? `Pagamento registrado; excedente de ${money(r.credit.amount)} virou crédito do cliente` : 'Pagamento registrado'); onDone(); }
    catch (err) { toast((err as Error).message, 'erro'); }
  };
  return (
    <Modal open onClose={onClose} title="Registrar pagamento manual" footer={<Button onClick={save}>Registrar</Button>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Use só para valores efetivamente recebidos/pagos fora do provedor (ex.: transferência conferida no extrato). Cobranças do Asaas baixam sozinhas quando o provedor confirma.</p>
        <Input label="Valor (R$)" inputMode="decimal" value={f.amount} onChange={(ev) => setF({ ...f, amount: ev.target.value })} hint={`Saldo: ${money(e.remaining)}`} />
        <Input label="Data do pagamento" type="date" max={todayIso()} value={f.occurredAt} onChange={(ev) => setF({ ...f, occurredAt: ev.target.value })} />
        <Select label="Forma" value={f.method} onChange={(ev) => setF({ ...f, method: ev.target.value })} options={METHODS.map((m) => ({ value: m, label: label(m) }))} />
        <Textarea label="Observação" rows={2} value={f.note} onChange={(ev) => setF({ ...f, note: ev.target.value })} />
      </div>
    </Modal>
  );
}

function ChargeModal({ e, onClose, onDone }: { e: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [method, setMethod] = useState('pix');
  const [dueDate, setDueDate] = useState(e.dueDate.slice(0, 10) < todayIso() ? todayIso() : e.dueDate.slice(0, 10));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api(`/finance/entries/${e.id}/charge`, { body: { method, dueDate } }); toast('Cobrança emitida no Asaas'); onDone(); }
    catch (err) { toast(err instanceof ApiError && err.status === 503 ? 'Conecte a conta Asaas em Configurações › Integrações' : (err as Error).message, 'erro'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Emitir cobrança no Asaas" footer={<Button loading={busy} onClick={save}>Emitir</Button>}>
      <div className="space-y-3">
        <p className="text-sm">Valor: <strong>{money(e.remaining)}</strong> para {e.contact?.name ?? '—'}{!e.contact?.document && <span className="text-critical"> — cliente sem CPF/CNPJ: complete o cadastro.</span>}</p>
        <Select label="Forma" value={method} onChange={(ev) => setMethod(ev.target.value)} options={[{ value: 'pix', label: 'Pix' }, { value: 'boleto', label: 'Boleto' }, { value: 'cartao', label: 'Cartão' }, { value: 'indefinido', label: 'Cliente escolhe' }]} />
        <Input label="Vencimento" type="date" min={todayIso()} value={dueDate} onChange={(ev) => setDueDate(ev.target.value)} />
        <p className="text-xs text-slate-500">Uma cobrança ativa por lançamento. Valor e vencimento ficam travados enquanto a cobrança estiver ativa.</p>
      </div>
    </Modal>
  );
}
