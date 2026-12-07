'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, Checkbox, fieldErrors, Input, PageHeader, Textarea, useApi, useToast } from '@/components/ui';
import { api } from '@/lib/api';

const STEPS = [
  { key: 'sociedade', label: 'Dados da sociedade' },
  { key: 'oabs', label: 'OABs' },
  { key: 'equipe', label: 'Equipe' },
  { key: 'areas', label: 'Áreas de atuação' },
  { key: 'calendario', label: 'Calendário' },
  { key: 'importacao', label: 'Importação' },
  { key: 'preferencias', label: 'Preferências' },
];

// Onboarding guiado (01.05): progresso salvo por etapa, pode ser retomado.
export default function Onboarding() {
  const router = useRouter();
  const toast = useToast();
  const { reload } = useSession();
  const org = useApi('/org');
  const [step, setStep] = useState('sociedade');
  const [data, setData] = useState<Record<string, any>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!org.data) return;
    const ob = org.data.onboarding ?? {};
    setStep(STEPS.some((s) => s.key === ob.step) ? ob.step : 'sociedade');
    setData({ ...(ob.data ?? {}), sociedade: { legalName: org.data.legalName ?? '', cnpj: org.data.cnpj ?? '', oabSociety: org.data.oabSociety ?? '', ...(ob.data?.sociedade ?? {}) } });
  }, [org.data]);
  if (!org.data) return null;
  const idx = STEPS.findIndex((s) => s.key === step);
  const cur = data[step] ?? {};
  const set = (k: string, v: unknown) => setData({ ...data, [step]: { ...cur, [k]: v } });
  const save = async (advance: boolean) => {
    setSaving(true); setErrors({});
    try {
      if (step === 'sociedade') await api('/org', { method: 'PATCH', body: { legalName: cur.legalName || null, cnpj: cur.cnpj || null, oabSociety: cur.oabSociety || null } });
      await api(`/org/onboarding/${step}`, { method: 'PUT', body: cur });
      if (advance) {
        if (idx === STEPS.length - 1) { await api('/org/onboarding/finish', { method: 'POST' }); await reload(); toast('Implantação concluída'); router.push('/painel'); }
        else setStep(STEPS[idx + 1].key);
      } else toast('Progresso salvo');
    } catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); } finally { setSaving(false); }
  };
  return (
    <>
      <PageHeader title="Implantação do escritório" subtitle="Você pode sair e retomar depois; o progresso fica salvo."
        actions={<Button variant="ghost" onClick={() => { sessionStorage.setItem('pular-onboarding', '1'); router.push('/painel'); }}>Fazer depois</Button>} />
      <ol className="mb-6 flex flex-wrap gap-2" aria-label="Etapas">
        {STEPS.map((s, i) => (
          <li key={s.key}>
            <button onClick={() => setStep(s.key)} aria-current={s.key === step ? 'step' : undefined}
              className={`rounded-full px-3 py-1 text-xs font-medium ${s.key === step ? 'bg-action text-white' : (org.data.onboarding?.done ?? []).includes(s.key) ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
              {i + 1}. {s.label}
            </button>
          </li>
        ))}
      </ol>
      <Card title={STEPS[idx].label}>
        <div className="max-w-xl space-y-4">
          {step === 'sociedade' && <>
            <Input label="Razão social" value={cur.legalName ?? ''} onChange={(e) => set('legalName', e.target.value)} />
            <Input label="CNPJ" value={cur.cnpj ?? ''} error={errors.cnpj} onChange={(e) => set('cnpj', e.target.value)} />
            <Input label="Registro da sociedade na OAB" value={cur.oabSociety ?? ''} onChange={(e) => set('oabSociety', e.target.value)} />
          </>}
          {step === 'oabs' && <Textarea label="Inscrições OAB dos advogados (uma por linha: número/UF — nome)" hint="Usadas nas próximas fases para captura de publicações; o cadastro não garante captura universal." value={cur.lista ?? ''} onChange={(e) => set('lista', e.target.value)} />}
          {step === 'equipe' && <p className="text-sm text-slate-600">Convide a equipe em <a className="text-action underline" href="/configuracoes/membros" target="_blank">Membros e equipes</a>. Você pode seguir sem convidar agora.</p>}
          {step === 'areas' && <Textarea label="Áreas de atuação (uma por linha)" value={cur.lista ?? ''} onChange={(e) => set('lista', e.target.value)} />}
          {step === 'calendario' && <><Input label="Fuso horário do escritório" value={cur.timezone ?? 'America/Sao_Paulo'} onChange={(e) => set('timezone', e.target.value)} /><p className="text-xs text-slate-500">Calendários de feriados por tribunal entram com o módulo de prazos (fase 3).</p></>}
          {step === 'importacao' && <p className="text-sm text-slate-600">Importe clientes por planilha CSV/XLSX em <a className="text-action underline" href="/contatos/importar" target="_blank">Importar contatos</a>, ou cadastre processos pelo número CNJ.</p>}
          {step === 'preferencias' && <Checkbox label="Receber resumo diário de urgências por e-mail (quando disponível)" checked={!!cur.resumoDiario} onChange={(e) => set('resumoDiario', e.target.checked)} />}
        </div>
        <div className="mt-6 flex justify-between">
          <Button variant="secondary" disabled={idx === 0} onClick={() => setStep(STEPS[idx - 1].key)}>Voltar</Button>
          <div className="flex gap-2">
            <Button variant="secondary" loading={saving} onClick={() => save(false)}>Salvar</Button>
            <Button loading={saving} onClick={() => save(true)}>{idx === STEPS.length - 1 ? 'Concluir' : 'Salvar e continuar'}</Button>
          </div>
        </div>
      </Card>
    </>
  );
}
