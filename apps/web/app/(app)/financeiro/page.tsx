'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Dunning, Entries, Fees, Invoices, Overview, Reconciliation, Settings } from '@/components/finance';
import { useSession } from '@/components/session';
import { Loading, PageHeader, Tabs } from '@/components/ui';

function Finance() {
  const { can } = useSession();
  const [tab, setTab] = useState(useSearchParams().get('tab') ?? 'visao');
  const tabs = [
    { key: 'visao', label: 'Visão geral' }, { key: 'lancamentos', label: 'Contas a pagar e receber' }, { key: 'honorarios', label: 'Honorários' }, { key: 'faturas', label: 'Faturas' },
    { key: 'conciliacao', label: 'Conciliação' }, { key: 'regua', label: 'Régua de cobrança' }, ...(can('financeiro', 'edit') ? [{ key: 'config', label: 'Configuração' }] : []),
  ];
  return (
    <>
      <PageHeader title="Financeiro" subtitle="Previsto, pago e conciliado são grandezas separadas. Pagamentos de cobranças só entram quando o provedor confirma." />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="mt-4">
        {tab === 'visao' && <Overview />}
        {tab === 'lancamentos' && <Entries />}
        {tab === 'honorarios' && <Fees />}
        {tab === 'faturas' && <Invoices />}
        {tab === 'conciliacao' && <Reconciliation />}
        {tab === 'regua' && <Dunning />}
        {tab === 'config' && <Settings />}
      </div>
    </>
  );
}
export default function Page() { return <Suspense fallback={<Loading />}><Finance /></Suspense>; }
