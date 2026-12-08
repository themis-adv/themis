'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, ButtonLink, Empty, ErrorBox, fieldErrors, Input, Loading, Modal, PageHeader, Pagination, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtCnj, fmtIso, label, todayIso } from '@/lib/api';

const RISK_TONE: Record<string, 'critico' | 'neutral' | 'blue'> = { alto: 'critico', normal: 'neutral', baixo: 'blue' };

function Inbox() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useSession();
  const keys = ['status', 'pending', 'unread', 'mine', 'source', 'linkStatus', 'risk', 'from', 'to', 'page'];
  const f = Object.fromEntries(keys.map((k) => [k, sp.get(k) ?? (k === 'page' ? '1' : '')]));
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const list = useApi(`/publications?${qs}`);
  const setF = (p: Record<string, string>) => router.replace(`/publicacoes?${new URLSearchParams(Object.entries({ ...f, page: '1', ...p }).filter(([, v]) => v))}`);
  const tab = f.pending ? 'pendentes' : f.unread ? 'nao_lidas' : f.mine ? 'minhas' : f.status || 'todas';
  const counts = list.data?.counts ?? {};
  return (
    <>
      <PageHeader title="Publicações e intimações" subtitle="Texto original preservado; tratamento registrado com responsável e histórico."
        actions={<>
          {can('configuracoes', 'view') && <ButtonLink variant="secondary" href="/configuracoes/oabs">OABs monitoradas</ButtonLink>}
          {can('publicacoes', 'create') && <ButtonLink href="/publicacoes?nova=1">Registrar manualmente</ButtonLink>}
        </>} />
      <Tabs value={tab} onChange={(k) => setF({ pending: k === 'pendentes' ? 'true' : '', unread: k === 'nao_lidas' ? 'true' : '', mine: k === 'minhas' ? 'true' : '', status: ['recebida', 'em_tratamento', 'tratada'].includes(k) ? k : '' })}
        tabs={[{ key: 'pendentes', label: 'Não tratadas' }, { key: 'nao_lidas', label: 'Não lidas' }, { key: 'minhas', label: 'Minhas' },
          { key: 'recebida', label: 'Recebidas', count: counts.recebida }, { key: 'em_tratamento', label: 'Em tratamento', count: counts.em_tratamento }, { key: 'tratada', label: 'Tratadas', count: counts.tratada }, { key: 'todas', label: 'Todas' }]} />
      <div className="mb-4 grid gap-3 sm:grid-cols-5">
        <Select label="Fonte" value={f.source} onChange={(e) => setF({ source: e.target.value })} placeholder="Todas" options={['djen', 'domicilio', 'manual', 'outro'].map((v) => ({ value: v, label: label(v) }))} />
        <Select label="Vínculo" value={f.linkStatus} onChange={(e) => setF({ linkStatus: e.target.value })} placeholder="Todos" options={['nao_vinculada', 'sugerida', 'ambigua', 'vinculada'].map((v) => ({ value: v, label: label(v) }))} />
        <Select label="Risco" value={f.risk} onChange={(e) => setF({ risk: e.target.value })} placeholder="Todos" options={['alto', 'normal', 'baixo'].map((v) => ({ value: v, label: label(v) }))} />
        <Input label="Disponibilizada de" type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} />
        <Input label="até" type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} />
      </div>
      {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data.rows.length ? (
        <Empty title="Nenhuma publicação neste filtro">Publicações chegam pela captura do DJEN (OABs monitoradas) ou por registro manual. Fontes não cobertas — como o Domicílio Judicial Eletrônico — precisam ser registradas manualmente.</Empty>
      ) : (
        <>
          <Table caption="Publicações" head={['Disponibilização', 'Processo', 'Tipo / órgão', 'Fonte', 'Vínculo', 'Risco', 'Status']}>
            {list.data.rows.map((p: any) => (
              <tr key={p.id} className={p.readAt ? '' : 'font-medium'}>
                <td className="whitespace-nowrap">{!p.readAt && <span className="sr-only">Não lida: </span>}{!p.readAt && <span className="mr-1 inline-block h-2 w-2 rounded-full bg-action" aria-hidden />}{fmtIso(p.availableAt)}</td>
                <td><Link href={`/publicacoes/${p.id}`} className="text-action hover:underline">{p.cnj ? fmtCnj(p.cnj) : p.processNumberRaw ?? 'Sem número'}</Link>
                  {p.relation !== 'nova' && <span className="ml-2"><Badge tone="atencao">{label(p.relation)}</Badge></span>}</td>
                <td className="max-w-xs"><span className="block truncate">{p.kind ?? '—'}</span><span className="block truncate text-xs text-slate-500">{[p.court, p.organ].filter(Boolean).join(' · ')}</span></td>
                <td>{label(p.source)}</td>
                <td><Badge tone={p.linkStatus === 'vinculada' ? 'green' : p.linkStatus === 'ambigua' ? 'atencao' : 'neutral'}>{label(p.linkStatus)}</Badge></td>
                <td><Badge tone={RISK_TONE[p.risk]}>{label(p.risk)}</Badge></td>
                <td>{label(p.status)}</td>
              </tr>
            ))}
          </Table>
          <Pagination page={Number(f.page)} pageSize={25} total={list.data.total} onPage={(n) => setF({ page: String(n) })} />
        </>
      )}
      <NewPublication open={sp.get('nova') === '1'} onClose={() => router.replace('/publicacoes')} onDone={(id) => router.push(`/publicacoes/${id}`)} />
    </>
  );
}

function NewPublication({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const { options } = useMembers();
  const [v, setV] = useState({ source: 'manual', availableAt: todayIso(), court: '', organ: '', kind: '', processNumber: '', text: '', link: '', assigneeId: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const submit = async () => {
    setBusy(true); setErr({});
    try {
      const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' && k !== 'text' ? null : x]));
      const r = await api('/publications', { body });
      toast(r.relation === 'duplicada' ? 'Conteúdo idêntico a outra publicação: registrada e marcada como duplicada (os dois registros foram preservados).' : 'Publicação registrada');
      onDone(r.id);
    } catch (e) { setErr(fieldErrors(e)); toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Registrar publicação manualmente" wide footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={busy} onClick={submit}>Registrar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Fonte" value={v.source} onChange={set('source')} options={[{ value: 'manual', label: 'Manual (portal, e-mail, diário)' }, { value: 'domicilio', label: 'Domicílio Judicial Eletrônico' }, { value: 'outro', label: 'Outra fonte' }]} />
        <Input label="Data de disponibilização" type="date" required value={v.availableAt} onChange={set('availableAt')} error={err.availableAt} />
        <Input label="Número do processo" value={v.processNumber} onChange={set('processNumber')} hint="O vínculo com o processo é confirmado depois, por uma pessoa." />
        <Input label="Tribunal (sigla)" value={v.court} onChange={set('court')} placeholder="TJSP" />
        <Input label="Órgão" value={v.organ} onChange={set('organ')} />
        <Input label="Tipo de comunicação" value={v.kind} onChange={set('kind')} placeholder="Intimação, citação…" />
        <Input label="Link de origem (https)" value={v.link} onChange={set('link')} error={err.link} />
        <Select label="Responsável" value={v.assigneeId} onChange={set('assigneeId')} placeholder="Sem responsável" options={options} />
      </div>
      <div className="mt-3"><Textarea label="Texto integral" required rows={10} value={v.text} onChange={set('text')} error={err.text} hint="Cole o texto exatamente como publicado. Ele não poderá ser editado depois." /></div>
    </Modal>
  );
}

export default function Page() { return <Suspense><Inbox /></Suspense>; }
