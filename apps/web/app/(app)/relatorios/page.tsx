'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, Tabs, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label } from '@/lib/api';

const iso = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const firstOfMonth = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };
const cell = (v: unknown) => {
  if (v == null || v === '') return '—';
  const t = String(v);
  if (/^-?\d+\.\d{2}$/.test(t)) return Number(t).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t.split('-').reverse().join('/');
  return t;
};
const FORMATS = [{ value: 'xlsx', label: 'Excel (XLSX)' }, { value: 'csv', label: 'CSV' }, { value: 'pdf', label: 'PDF' }];

function Run({ reports }: { reports: any[] }) {
  const { can } = useSession();
  const toast = useToast();
  const { options } = useMembers();
  const [key, setKey] = useState(reports[0]?.key ?? '');
  const [p, setP] = useState({ from: firstOfMonth(), to: iso(new Date()), responsibleId: '', area: '', basis: 'ativos' });
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const qs = () => new URLSearchParams(Object.entries(p).filter(([k, v]) => v && (k !== 'basis' || key === 'processos')) as [string, string][]).toString();
  const run = async () => { setBusy('run'); try { setRes(await api(`/reports/${key}?${qs()}`)); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(''); } };
  const exp = async (format: string) => {
    setBusy(format);
    try { const body = Object.fromEntries(Object.entries(p).filter(([k, v]) => v && (k !== 'basis' || key === 'processos'))); const x = await api(`/reports/${key}/export`, { body: { ...body, format } }); location.href = `/api/reports/exports/${x.id}/download`; toast('Arquivo gerado; fica disponível por 24 h em Exportações'); }
    catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(''); }
  };
  return (
    <div className="space-y-6">
      <Card title="Parâmetros">
        <div className="grid gap-4 sm:grid-cols-3">
          <Select label="Relatório" value={key} onChange={(e) => { setKey(e.target.value); setRes(null); }} options={reports.map((r) => ({ value: r.key, label: r.title }))} />
          <Input label="De" type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} />
          <Input label="Até" type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} />
          <Select label="Responsável" value={p.responsibleId} onChange={(e) => setP({ ...p, responsibleId: e.target.value })} options={[{ value: '', label: 'Todos' }, ...options]} />
          <Input label="Área" value={p.area} onChange={(e) => setP({ ...p, area: e.target.value })} />
          {key === 'processos' && <Select label="Base" value={p.basis} onChange={(e) => setP({ ...p, basis: e.target.value })} options={[{ value: 'ativos', label: 'Ativos ao fim do período' }, { value: 'criados', label: 'Cadastrados no período' }, { value: 'encerrados', label: 'Encerrados no período' }]} />}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button loading={busy === 'run'} onClick={run}>Gerar</Button>
          {can('relatorios', 'export') && FORMATS.map((f) => <Button key={f.value} variant="secondary" loading={busy === f.value} onClick={() => exp(f.value)}>Exportar {f.label}</Button>)}
        </div>
        <p className="mt-2 text-xs text-slate-500">Só entram registros que você pode ver. Exportações ficam registradas na auditoria.</p>
      </Card>
      {res && <>
        <Card title={`${res.title} · ${fmtDate(res.period.from)} a ${fmtDate(res.period.to)}`}>
          <dl className="grid gap-3 sm:grid-cols-3">{res.summary.map((s: any) => <div key={s.label} className="rounded-lg border border-slate-200 p-3"><dt className="text-xs text-slate-500">{s.label}</dt><dd className="text-lg font-semibold">{cell(s.value)}</dd></div>)}</dl>
          {res.notes.length > 0 && <ul className="mt-3 list-disc pl-5 text-xs text-slate-500">{res.notes.map((n: string) => <li key={n}>{n}</li>)}</ul>}
        </Card>
        {res.groups.map((g: any) => (
          <Card key={g.title} title={g.title}>{!g.rows.length ? <p className="text-sm text-slate-500">Sem dados.</p> : <Table head={['', 'Valor', '']}>{g.rows.map((r: any, i: number) => <tr key={i}><td>{label(r.label)}</td><td>{cell(r.value)}</td><td className="text-xs text-slate-500">{r.extra}</td></tr>)}</Table>}</Card>
        ))}
        <Card title={`Linhas (${res.rows.length})`}>
          {!res.rows.length ? <Empty title="Nenhum registro no período" /> : (
            <div className="overflow-x-auto"><Table head={res.columns.map((c: any) => c.label)}>{res.rows.slice(0, 500).map((r: any, i: number) => <tr key={i}>{res.columns.map((c: any) => <td key={c.key}>{cell(r[c.key])}</td>)}</tr>)}</Table></div>
          )}
          {res.rows.length > 500 && <p className="mt-2 text-xs text-slate-500">Mostrando 500 linhas; exporte para ver todas.</p>}
        </Card>
      </>}
    </div>
  );
}

function Exports() {
  const r = useApi('/reports/exports');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  return (
    <Card title="Exportações recentes">
      {!r.data.length ? <Empty title="Nenhuma exportação" /> : (
        <Table head={['Relatório', 'Formato', 'Gerado em', 'Expira', '']}>{r.data.map((x: any) => {
          const alive = x.status === 'pronto' && new Date(x.expiresAt) > new Date();
          return <tr key={x.id}><td>{label(x.report)}</td><td>{x.format.toUpperCase()}</td><td>{fmtDate(x.createdAt, true)}</td><td>{fmtDate(x.expiresAt, true)}</td><td>{alive ? <a className="text-action hover:underline" href={`/api/reports/exports/${x.id}/download`}>Baixar</a> : <Badge>Expirado</Badge>}</td></tr>;
        })}</Table>
      )}
      <p className="mt-2 text-xs text-slate-500">Arquivos ficam disponíveis por 24 horas e depois são apagados.</p>
    </Card>
  );
}

function Schedules({ reports }: { reports: any[] }) {
  const { can } = useSession();
  const toast = useToast();
  const { options, name } = useMembers();
  const r = useApi('/reports/schedules');
  const [ed, setEd] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const title = (k: string) => reports.find((x) => x.key === k)?.title ?? k;
  return (
    <Card title="Envios agendados" actions={can('relatorios', 'export') && <Button size="sm" onClick={() => setEd({ name: '', report: reports[0]?.key, format: 'xlsx', frequency: 'mensal', recipientIds: [], active: true })}>Novo agendamento</Button>}>
      <p className="mb-3 text-xs text-slate-500">O e-mail leva só um link; o arquivo exige login e cada destinatário precisa ter acesso ao relatório.</p>
      {!r.data.length ? <Empty title="Nenhum agendamento" /> : (
        <Table head={['Nome', 'Relatório', 'Frequência', 'Destinatários', 'Próximo envio', '']}>{r.data.map((x: any) => (
          <tr key={x.id}><td>{x.name}{!x.active && <> <Badge>Pausado</Badge></>}</td><td>{title(x.report)}</td><td>{label(x.frequency)}</td><td>{x.recipientIds.map(name).join(', ')}</td><td>{fmtDate(x.nextRunAt, true)}</td>
            <td className="space-x-2 whitespace-nowrap">{can('relatorios', 'export') && <>
              <Button size="sm" variant="ghost" onClick={() => setEd({ ...x })}>Editar</Button>
              <Button size="sm" variant="ghost" onClick={async () => { if (!confirm('Excluir agendamento?')) return; try { await api(`/reports/schedules/${x.id}`, { method: 'DELETE' }); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Excluir</Button>
            </>}</td></tr>
        ))}</Table>
      )}
      <Modal open={!!ed} onClose={() => setEd(null)} title={ed?.id ? 'Editar agendamento' : 'Novo agendamento'} footer={<Button onClick={async () => {
        const body = { name: ed.name, report: ed.report, format: ed.format, frequency: ed.frequency, recipientIds: ed.recipientIds, params: ed.params ?? {}, active: ed.active };
        try { await api(ed.id ? `/reports/schedules/${ed.id}` : '/reports/schedules', { method: ed.id ? 'PUT' : 'POST', body }); toast('Agendamento salvo'); setEd(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Salvar</Button>}>
        {ed && <div className="space-y-3">
          <Input label="Nome" required value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />
          <Select label="Relatório" value={ed.report} onChange={(e) => setEd({ ...ed, report: e.target.value })} options={reports.map((x) => ({ value: x.key, label: x.title }))} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Formato" value={ed.format} onChange={(e) => setEd({ ...ed, format: e.target.value })} options={FORMATS} />
            <Select label="Frequência" value={ed.frequency} onChange={(e) => setEd({ ...ed, frequency: e.target.value })} options={[{ value: 'semanal', label: 'Semanal (semana anterior)' }, { value: 'mensal', label: 'Mensal (mês anterior)' }]} />
          </div>
          <fieldset><legend className="text-sm font-medium">Destinatários</legend>{options.map((o) => <Checkbox key={o.value} label={o.label} checked={ed.recipientIds.includes(o.value)} onChange={(e) => setEd({ ...ed, recipientIds: e.target.checked ? [...ed.recipientIds, o.value] : ed.recipientIds.filter((x: string) => x !== o.value) })} />)}</fieldset>
          <Checkbox label="Ativo" checked={ed.active} onChange={(e) => setEd({ ...ed, active: e.target.checked })} />
        </div>}
      </Modal>
    </Card>
  );
}

// 18.01–18.05 Relatórios gerenciais, exportação e envio agendado.
export default function ReportsPage() {
  const list = useApi('/reports');
  const [tab, setTab] = useState('gerar');
  if (list.loading) return <Loading />;
  if (list.error) return <ErrorBox error={list.error} onRetry={list.reload} />;
  return (
    <>
      <PageHeader title="Relatórios" subtitle={<>Indicadores de processos, tarefas, captação, financeiro e êxito. <Link className="text-action hover:underline" href="/painel">Voltar ao painel</Link></>} />
      <Tabs tabs={[{ key: 'gerar', label: 'Gerar' }, { key: 'exportacoes', label: 'Exportações' }, { key: 'agendados', label: 'Agendados' }]} value={tab} onChange={setTab} />
      {tab === 'gerar' && <Run reports={list.data} />}
      {tab === 'exportacoes' && <Exports />}
      {tab === 'agendados' && <Schedules reports={list.data} />}
    </>
  );
}
