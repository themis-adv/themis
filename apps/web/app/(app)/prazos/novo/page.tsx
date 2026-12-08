'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { CalcMemory } from '@/components/deadline-calc';
import { useMembers } from '@/components/members';
import { ProcessSearch } from '@/components/process-search';
import { useSession } from '@/components/session';
import { Button, Card, Checkbox, ErrorBox, fieldErrors, Input, PageHeader, Select, useToast } from '@/components/ui';
import { api, fmtIso, label, todayIso } from '@/lib/api';

const PROCS = ['cpc', 'clt', 'jec', 'cpp', 'corridos'];
const EVENTS = ['disponibilizacao_dje', 'publicacao', 'intimacao', 'data_inicio'];

function NewDeadline() {
  const sp = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { me } = useSession();
  const { options } = useMembers();
  const g = (k: string, d = '') => sp.get(k) ?? d;
  const [v, setV] = useState({
    title: g('title'), processId: g('processId'), publicationId: g('publicationId'), procedure: g('procedure', 'cpc'), eventType: g('eventType', 'intimacao'), eventDate: g('eventDate', todayIso()),
    days: g('days', '15'), doubled: false, doubledReason: '', court: g('court'), locality: '', criminalUrgent: false, legalBasis: g('legalBasis'), suggestedDate: g('suggestedDate'),
    responsibleId: me!.user.id, reviewerId: '', requireReview: true, internalDaysBefore: '2',
  });
  const [preview, setPreview] = useState<any>(null);
  const [pErr, setPErr] = useState<unknown>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const calcBody = { procedure: v.procedure, eventType: v.eventType, eventDate: v.eventDate, days: Number(v.days), doubled: v.doubled, doubledReason: v.doubledReason || null, court: v.court || null, locality: v.locality || null, criminalUrgent: v.criminalUrgent };
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.eventDate) || !(Number(v.days) > 0)) { setPreview(null); return; }
    const t = setTimeout(() => api('/deadlines/preview', { body: calcBody }).then((r) => { setPreview(r); setPErr(null); }).catch((e) => { setPreview(null); setPErr(e); }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(calcBody)]);

  const submit = async () => {
    setBusy(true); setErr({});
    try {
      const r = await api('/deadlines', { body: { ...calcBody, title: v.title, processId: v.processId || null, publicationId: v.publicationId || null, legalBasis: v.legalBasis || null, suggestedDate: v.suggestedDate || null,
        responsibleId: v.responsibleId, reviewerId: v.reviewerId || null, requireReview: v.requireReview, internalDaysBefore: Number(v.internalDaysBefore) } });
      toast('Prazo criado. Valide a data fatal na ficha do prazo.');
      router.push(`/prazos/${r.id}`);
    } catch (e) { setErr(fieldErrors(e)); toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Novo prazo" back={{ href: '/prazos', label: 'Prazos' }} subtitle={v.publicationId ? 'Criado a partir de uma publicação. Confira todos os campos antes de salvar.' : undefined} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Dados do prazo">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Input label="Natureza do prazo" required value={v.title} onChange={set('title')} error={err.title} placeholder="Ex.: contestação" /></div>
            {!v.publicationId && <div className="sm:col-span-2"><ProcessSearch label="Processo" value={v.processId} onChange={(id) => setV({ ...v, processId: id })} /></div>}
            <Select label="Regra de contagem" value={v.procedure} onChange={set('procedure')} options={PROCS.map((x) => ({ value: x, label: label(x) }))} />
            <Select label="Evento inicial" value={v.eventType} onChange={set('eventType')} options={EVENTS.map((x) => ({ value: x, label: label(x) }))} />
            <Input label="Data do evento" type="date" required value={v.eventDate} onChange={set('eventDate')} error={err.eventDate} />
            <Input label="Quantidade de dias" type="number" min={1} max={365} required value={v.days} onChange={set('days')} error={err.days} />
            <Input label="Tribunal (sigla)" value={v.court} onChange={set('court')} hint="Usado para aplicar o calendário forense aprovado." />
            <Input label="Comarca" value={v.locality} onChange={set('locality')} />
            <div className="sm:col-span-2"><Input label="Fundamento legal" value={v.legalBasis} onChange={set('legalBasis')} placeholder="Ex.: CPC, art. 335" /></div>
            <div className="sm:col-span-2 space-y-2">
              <Checkbox label="Prazo em dobro (ex.: Fazenda Pública, Defensoria, litisconsortes com procuradores distintos em autos físicos)" checked={v.doubled} onChange={set('doubled')} />
              {v.doubled && <Input label="Motivo do prazo em dobro" required value={v.doubledReason} onChange={set('doubledReason')} />}
              {v.procedure === 'cpp' && <Checkbox label="Réu preso, Lei Maria da Penha ou medida urgente (corre durante o recesso — CPP, art. 798-A)" checked={v.criminalUrgent} onChange={set('criminalUrgent')} />}
            </div>
          </div>
        </Card>
        <div className="space-y-6">
          <Card title="Cálculo (prévia)">
            {pErr ? <ErrorBox error={pErr} /> : preview ? <CalcMemory c={preview} /> : <p className="text-sm text-slate-500">Preencha evento e dias para calcular.</p>}
            {v.suggestedDate && <p className="mt-3 text-xs text-slate-600">Data sugerida (IA ou outra fonte): {fmtIso(v.suggestedDate)} — fica registrada separadamente e não substitui a validação.</p>}
          </Card>
          <Card title="Responsáveis">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Responsável" required value={v.responsibleId} onChange={set('responsibleId')} options={options} error={err.responsibleId} />
              <Select label="Revisor" value={v.reviewerId} onChange={set('reviewerId')} placeholder="Sem revisor" options={options.filter((o) => o.value !== v.responsibleId)} />
              <Input label="Prazo interno (dias úteis antes)" type="number" min={0} max={30} value={v.internalDaysBefore} onChange={set('internalDaysBefore')} />
              <div className="flex items-end"><Checkbox label="Exigir revisão antes do protocolo" checked={v.requireReview} onChange={set('requireReview')} /></div>
            </div>
          </Card>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => router.back()}>Cancelar</Button><Button loading={busy} onClick={submit}>Criar prazo</Button></div>
        </div>
      </div>
    </>
  );
}

export default function Page() { return <Suspense><NewDeadline /></Suspense>; }
