'use client';

import Link from 'next/link';
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react';
import { useSession } from '@/components/session';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Severity, useApi } from '@/components/ui';
import { label, money } from '@/lib/api';

function Stat({ label: l, value, href, hint }: { label: string; value: number | string; href: string; hint?: string }) {
  return (
    <Link href={href} className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-action dark:border-slate-700 dark:bg-slate-900">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{l}</p>
      <p className="mt-1 text-3xl font-semibold text-navy dark:text-white">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <span className="mt-2 inline-flex items-center gap-1 text-xs text-action opacity-0 group-hover:opacity-100">Ver lista <ArrowRight className="h-3 w-3" aria-hidden /></span>
    </Link>
  );
}

export default function Dashboard() {
  const { me } = useSession();
  const d = useApi('/dashboard');
  const u = useApi('/urgencies');
  const cl = useApi(me?.role === 'admin' ? '/org/checklist' : null);
  if (d.loading) return <Loading />;
  if (d.error) return <ErrorBox error={d.error} onRetry={d.reload} />;
  const c = d.data.cards;
  const pending = cl.data?.filter((x: any) => !x.done) ?? [];
  return (
    <>
      <PageHeader title={`Olá, ${me!.user.name.split(' ')[0]}`} subtitle={<>Atualizado em {new Date(d.data.generatedAt).toLocaleString('pt-BR')}</>} />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {c.processos && <Stat label="Processos ativos" value={c.processos.ativos} href="/processos?status=ativo" hint={`${c.processos.meus} sob sua responsabilidade`} />}
        {c.processos && <Stat label="Monitorados" value={c.processos.monitorados} href="/processos?monitoring=ativo" hint={c.processos.falhasMonitoramento ? `${c.processos.falhasMonitoramento} com falha` : 'Sem falhas'} />}
        {c.casos && <Stat label="Casos em andamento" value={(c.casos.porStatus.aberto ?? 0) + (c.casos.porStatus.em_andamento ?? 0)} href="/casos" hint={`${c.casos.meus} seus`} />}
        {c.crm && <Stat label="Leads em aberto" value={c.crm.leadsAbertos} href="/crm" hint={`${c.crm.atendimentosProximos7d} atendimento(s) em 7 dias`} />}
        {c.prazos && <Stat label="Prazos vencidos ou críticos" value={c.prazos.vencidos + c.prazos.criticos} href="/prazos?open=true" hint={`${c.prazos.urgentes} urgente(s) · ${c.prazos.naoValidados} sem validação`} />}
        {c.publicacoes && <Stat label="Publicações não tratadas" value={c.publicacoes.naoTratadas} href="/publicacoes?pending=true" hint={`${c.publicacoes.naoLidas} não lida(s) · ${c.publicacoes.vinculoPendente} sem processo`} />}
        {c.tarefas && <Stat label="Minhas tarefas abertas" value={c.tarefas.minhas} href="/tarefas?view=minhas" hint={`${c.tarefas.atrasadas} atrasada(s) · ${c.tarefas.aguardandoMinhaRevisao} p/ revisar`} />}
        {c.agenda && <Stat label="Compromissos em 7 dias" value={c.agenda.proximos7d} href="/agenda" hint={`${c.agenda.audiencias7d} audiência(s)`} />}
        {c.financeiro && <Stat label="A receber vencido" value={money(c.financeiro.receberVencido.total)} href="/financeiro?tab=lancamentos" hint={`${c.financeiro.receberVencido.count} conta(s) · ${money(c.financeiro.receber30d.total)} a receber em 30 dias`} />}
        {c.financeiro && <Stat label="A pagar em 7 dias" value={money(c.financeiro.pagar7d.total)} href="/financeiro?tab=lancamentos" hint={`${c.financeiro.pagar7d.count} conta(s), incluindo vencidas`} />}
        {c.contratos && <Stat label="Contratos aguardando" value={(c.contratos.porStatus.em_revisao ?? 0) + (c.contratos.porStatus.enviado ?? 0)} href="/contratos" hint={`${c.contratos.porStatus.em_revisao ?? 0} em revisão · ${c.contratos.porStatus.enviado ?? 0} aguardando assinatura`} />}
        {c.documentos && <Stat label="Minutas em revisão" value={c.documentos.minutasEmRevisao} href="/documentos?tab=minutas" hint={`${c.documentos.enviadosPeloCliente7d} arquivo(s) enviados por clientes em 7 dias`} />}
        {c.timesheet && <Stat label="Horas para aprovar" value={c.timesheet.aguardandoAprovacao} href="/horas?status=enviado" />}
        {c.clientes && <Stat label="Clientes" value={c.clientes.total} href="/contatos?isClient=true" />}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Central de urgências" className="lg:col-span-2">
          {u.loading ? <Loading /> : u.error ? <ErrorBox error={u.error} /> : !u.data.items.length ? (
            <Empty title="Nada exige ação agora">Itens aparecem aqui quando um prazo se aproxima, uma publicação aguarda tratamento, uma tarefa atrasa, uma audiência se aproxima ou uma integração falha.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {u.data.items.map((i: any, idx: number) => (
                <li key={idx} className="flex items-start gap-3 py-3">
                  <Severity level={i.severity} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{i.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{i.reason}</p>
                  </div>
                  <Link href={i.link} className="shrink-0 text-xs font-medium text-action hover:underline">{i.action}</Link>
                </li>
              ))}
            </ul>
          )}
          {u.data?.notCovered?.length > 0 && <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">Ainda não monitorado nesta fase: {u.data.notCovered.join('; ')}.</p>}
        </Card>
        <div className="space-y-6">
          {pending.length > 0 && (
            <Card title="Implantação">
              <ul className="space-y-2">
                {cl.data.map((x: any) => (
                  <li key={x.key} className="flex items-center gap-2 text-sm">
                    {x.done ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Concluído" /> : <Circle className="h-4 w-4 text-slate-400" aria-label="Pendente" />}
                    <span className={x.done ? 'text-slate-500 line-through' : ''}>{x.label}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {d.data.unavailable.length > 0 && (
            <Card title="Módulos das próximas fases">
              <ul className="space-y-2 text-sm">
                {d.data.unavailable.map((m: any) => <li key={m.key} className="flex justify-between"><span>{m.label}</span><Badge>Fase {m.phase}</Badge></li>)}
              </ul>
            </Card>
          )}
          {c.casos && (
            <Card title="Casos por status">
              <ul className="space-y-1 text-sm">
                {Object.entries(c.casos.porStatus).map(([k, v]) => <li key={k} className="flex justify-between"><Link href={`/casos?status=${k}`} className="hover:underline">{label(k)}</Link><span className="font-medium">{v as number}</span></li>)}
                {!Object.keys(c.casos.porStatus).length && <li className="text-slate-500">Nenhum caso cadastrado.</li>}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
