'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { blankProcess, ProcessFields, toProcessBody } from '@/components/process-fields';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, fieldErrors, Input, KV, PageHeader, Tabs, useApi, useToast } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

// 07.01 Cadastro de processo: consulta real ao DataJud com prévia, ou cadastro manual.
function NewProcess() {
  const { me } = useSession();
  const router = useRouter();
  const sp = useSearchParams();
  const toast = useToast();
  const teams = useApi('/teams');
  const integ = useApi('/integrations');
  const [mode, setMode] = useState(sp.get('modo') ?? 'consulta');
  const [cnj, setCnj] = useState('');
  const [lookup, setLookup] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<any>(blankProcess(me!.user.id));
  const [monitor, setMonitor] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const datajud = integ.data?.connectors?.find((c: any) => c.key === 'datajud');
  const configured = datajud?.status === 'disponivel';

  async function consult(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setLookup(null);
    try { setLookup(await api(`/processes/lookup/${encodeURIComponent(cnj.replace(/\D/g, ''))}`)); }
    catch (err) { toast((err as Error).message, 'erro'); }
    finally { setBusy(false); }
  }
  async function doImport() {
    setBusy(true); setErrors({});
    try {
      const { cnj: _c, nonCnjNumber: _n, ...rest } = toProcessBody(f);
      const p = await api('/processes/import', { body: { ...rest, cnj: cnj.replace(/\D/g, ''), monitor } });
      toast(`Processo importado com ${p.imported} movimentação(ões)`);
      router.push(`/processos/${p.id}`);
    } catch (err) { setErrors(fieldErrors(err)); toast((err as Error).message, 'erro'); } finally { setBusy(false); }
  }
  async function manual(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErrors({});
    try { const p = await api('/processes', { body: toProcessBody(f) }); toast('Processo cadastrado'); router.push(`/processos/${p.id}`); }
    catch (err) { setErrors(fieldErrors(err)); toast((err as Error).message, 'erro'); } finally { setBusy(false); }
  }
  const lp = lookup?.process;
  return (
    <>
      <PageHeader back={{ href: '/processos', label: 'Processos' }} title="Novo processo" />
      <Tabs tabs={[{ key: 'consulta', label: 'Consultar no DataJud' }, { key: 'manual', label: 'Cadastro manual' }]} value={mode} onChange={setMode} />
      {mode === 'consulta' && (
        <div className="space-y-6">
          {integ.data && !configured && (
            <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-medium">Conector DataJud não configurado neste ambiente.</p>
              <p>A consulta não será feita e nenhum dado será simulado. Configure a variável <code>DATAJUD_API_KEY</code> com a chave pública vigente do CNJ, ou <button className="underline" onClick={() => setMode('manual')}>cadastre manualmente</button>.</p>
            </div>
          )}
          <Card title="Consulta por número CNJ">
            <form onSubmit={consult} className="flex flex-wrap items-end gap-3">
              <div className="w-80 max-w-full"><Input label="Número CNJ" required value={cnj} onChange={(e) => setCnj(e.target.value)} placeholder="0000000-00.0000.0.00.0000" /></div>
              <Button type="submit" loading={busy}>Consultar</Button>
            </form>
            <p className="mt-3 text-xs text-slate-500">Fonte: API Pública do DataJud (CNJ). Busca por OAB não está disponível: não há provedor autorizado integrado.</p>
          </Card>
          {lookup && !lookup.found && (
            <div role="alert" className="rounded-lg border border-slate-300 bg-white p-4 text-sm dark:bg-slate-900">
              <p className="font-medium">Consulta sem resultado</p>
              <p>{lookup.error.message}</p>
              <p className="mt-1 text-xs text-slate-500">Consultado em {fmtDate(lookup.consultedAt, true)}.</p>
              {lookup.alreadyRegistered && <p className="mt-2">Este número já está cadastrado: <Link className="text-action underline" href={`/processos/${lookup.alreadyRegistered}`}>abrir processo</Link>.</p>}
              <Button className="mt-3" variant="secondary" onClick={() => { setF({ ...f, cnj }); setMode('manual'); }}>Cadastrar manualmente</Button>
            </div>
          )}
          {lookup?.found && (
            <>
              <Card title={<>Prévia — {lp.cnjFormatted} <Badge tone="blue">Dados do DataJud</Badge></>}>
                {lookup.alreadyRegistered ? <p className="mb-3 text-sm">Já cadastrado: <Link className="text-action underline" href={`/processos/${lookup.alreadyRegistered}`}>abrir processo</Link>.</p> : null}
                <KV items={[['Tribunal', lp.court], ['Órgão julgador', lp.organ], ['Classe', lp.className], ['Assunto', lp.subject], ['Grau', lp.grade], ['Ajuizamento', lp.filedAt ? fmtDate(lp.filedAt) : null], ['Sistema', lp.system], ['Última atualização na fonte', lp.sourceUpdatedAt ? fmtDate(lp.sourceUpdatedAt, true) : null], ['Movimentações', String(lp.movementsTotal)], ['Consultado em', fmtDate(lookup.consultedAt, true)]]} />
                <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-slate-600">{lookup.limitations.map((l: string) => <li key={l}>{l}</li>)}</ul>
                {lp.movements.length > 0 && <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Últimas movimentações</summary>
                  <ol className="mt-2 space-y-1 text-sm">{lp.movements.map((m: any) => <li key={m.dedupHash}><span className="text-slate-500">{fmtDate(m.occurredAt, true)}</span> — {m.description}</li>)}</ol></details>}
              </Card>
              {!lookup.alreadyRegistered && (
                <Card title="Complete e confirme a importação">
                  <ProcessFields f={f} setF={setF} errors={errors} teams={teams.data ?? []} hideNumber />
                  <div className="mt-4"><Checkbox label="Monitorar este processo (sincronização periódica com o DataJud)" checked={monitor} onChange={(e) => setMonitor(e.target.checked)} /></div>
                  <p className="mt-2 text-xs text-slate-500">Campos que você deixar vazios são preenchidos com os dados do DataJud.</p>
                  <div className="mt-4"><Button loading={busy} onClick={doImport}>Importar processo</Button></div>
                </Card>
              )}
            </>
          )}
        </div>
      )}
      {mode === 'manual' && (
        <form onSubmit={manual}><Card>
          <ProcessFields f={f} setF={setF} errors={errors} teams={teams.data ?? []} />
          <p className="mt-4 text-xs text-slate-500">Para vincular a um caso use “Judicializar” na ficha do caso. O cliente do caso entra como parte automaticamente.</p>
          <div className="mt-4"><Button type="submit" loading={busy}>Cadastrar</Button></div>
        </Card></form>
      )}
    </>
  );
}
export default function Page() { return <Suspense><NewProcess /></Suspense>; }
