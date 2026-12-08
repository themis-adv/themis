'use client';

import { Badge, Card, Empty, ErrorBox, Loading, Table, useApi } from '@/components/ui';
import { brl, fmtDate, label } from '@/lib/api';

export default function PortalBilling() {
  const r = useApi('/portal/billing');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const { contracts, charges } = r.data;
  return (
    <>
      <h1 className="text-xl font-semibold text-navy">Contratos e pagamentos</h1>
      <Card title="Contratos">
        {!contracts.length ? <Empty title="Nenhum contrato" /> : (
          <ul className="divide-y divide-slate-100">{contracts.map((c: any) => (
            <li key={c.id} className="flex items-center justify-between py-2 text-sm">
              <span>{c.title} <Badge>{label(c.status)}</Badge></span>
              {c.signUrl && <a className="rounded-lg bg-action px-3 py-1.5 text-white" href={c.signUrl} target="_blank" rel="noopener noreferrer">Assinar</a>}
            </li>
          ))}</ul>
        )}
      </Card>
      <Card title="Cobranças em aberto">
        {!charges.length ? <Empty title="Nenhuma cobrança em aberto" /> : (
          <Table head={['Descrição', 'Vencimento', 'Valor', 'Situação', '']}>{charges.map((c: any, i: number) => (
            <tr key={i}><td>{c.description ?? '—'}</td><td>{fmtDate(c.dueDate)}</td><td>{brl(Math.round(Number(c.amount) * 100))}</td><td><Badge tone={c.status === 'vencida' ? 'critico' : 'atencao'}>{label(c.status)}</Badge></td>
              <td className="space-x-3">{c.invoiceUrl && <a className="text-action hover:underline" href={c.invoiceUrl} target="_blank" rel="noopener noreferrer">Pagar</a>}{c.bankSlipUrl && <a className="text-action hover:underline" href={c.bankSlipUrl} target="_blank" rel="noopener noreferrer">Boleto</a>}</td></tr>
          ))}</Table>
        )}
        <p className="mt-3 text-xs text-slate-500">O pagamento é feito no ambiente do provedor de cobrança. Dúvidas sobre valores: envie uma mensagem.</p>
      </Card>
    </>
  );
}
