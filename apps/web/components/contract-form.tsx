'use client';

import { useState } from 'react';
import { ContactPicker } from './contact-picker';
import { useMembers } from './members';
import { Button, Input, Select, Textarea } from './ui';
import { label, parseMoney } from '@/lib/api';

export const CONTRACT_KINDS = ['honorarios', 'procuracao', 'prestacao_servicos', 'outro'];
export const STATUS_TONE: Record<string, 'neutral' | 'atencao' | 'blue' | 'green' | 'critico'> = { rascunho: 'neutral', em_revisao: 'atencao', aprovado: 'blue', enviado: 'atencao', assinado: 'green', arquivado: 'neutral', cancelado: 'critico' };
export const LEVELS = ['simples', 'avancada', 'qualificada'];
export const LEVEL_HELP: Record<string, string> = {
  simples: 'Assinatura na tela com e-mail. Adequada à maioria dos contratos com clientes.',
  avancada: 'Exige CPF de cada signatário e código enviado por e-mail (identificação do signatário).',
  qualificada: 'Certificado ICP-Brasil. Não é feita pela integração: colha com certificado digital e registre o PDF assinado.',
};

export interface Signer { name: string; email: string; cpf: string; phone: string; role: string }
export interface ContractData {
  kind: string; title: string; contactId: string; responsibleId: string; scope: string; signatureLevel: string; signers: Signer[];
  fees: { modality: string; total: string; installments: string; firstDueDate: string; successPercent: string; successTrigger: string; hourlyRate: string } | null;
  effectiveFrom: string; effectiveTo: string;
}

export const emptyContract = (): ContractData => ({ kind: 'honorarios', title: '', contactId: '', responsibleId: '', scope: '', signatureLevel: 'simples', signers: [{ name: '', email: '', cpf: '', phone: '', role: 'Contratante' }], fees: { modality: 'parcelado', total: '', installments: '2', firstDueDate: '', successPercent: '', successTrigger: '', hourlyRate: '' }, effectiveFrom: '', effectiveTo: '' });

/** Converte o formulário no corpo aceito pela API (valores monetários validados). */
export function toBody(f: ContractData) {
  const m = (v: string) => (v.trim() ? parseMoney(v) : null);
  const fees = f.fees && f.kind === 'honorarios' ? {
    modality: f.fees.modality, total: m(f.fees.total), installments: f.fees.modality === 'parcelado' || f.fees.modality === 'misto' ? Number(f.fees.installments) || null : null,
    firstDueDate: f.fees.firstDueDate || null, successPercent: f.fees.successPercent.replace(',', '.') || null, successTrigger: f.fees.successTrigger || null, hourlyRate: m(f.fees.hourlyRate),
  } : null;
  return {
    kind: f.kind, title: f.title, contactId: f.contactId, responsibleId: f.responsibleId, scope: f.scope || null, signatureLevel: f.signatureLevel,
    signers: f.signers.filter((s) => s.name.trim()).map((s) => ({ name: s.name, email: s.email || null, cpf: s.cpf.replace(/\D/g, '') || null, phone: s.phone || null, role: s.role || null })),
    fees, effectiveFrom: f.effectiveFrom || null, effectiveTo: f.effectiveTo || null,
  };
}

export function ContractFields({ f, set, errors = {} }: { f: ContractData; set: (f: ContractData) => void; errors?: Record<string, string> }) {
  const { options } = useMembers();
  const [, force] = useState(0);
  const fee = f.fees ?? emptyContract().fees!;
  const setFee = (p: Partial<typeof fee>) => set({ ...f, fees: { ...fee, ...p } });
  const setSigner = (i: number, p: Partial<Signer>) => set({ ...f, signers: f.signers.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Tipo" value={f.kind} onChange={(e) => set({ ...f, kind: e.target.value })} options={CONTRACT_KINDS.map((k) => ({ value: k, label: label(k) }))} />
        <Input label="Título" required value={f.title} onChange={(e) => set({ ...f, title: e.target.value })} error={errors.title} />
        <ContactPicker label="Cliente" required value={f.contactId} onChange={(id, name) => { set({ ...f, contactId: id, signers: f.signers[0]?.name || !name ? f.signers : [{ ...f.signers[0], name }] }); force((x) => x + 1); }} />
        <Select label="Advogado responsável" required value={f.responsibleId} onChange={(e) => set({ ...f, responsibleId: e.target.value })} placeholder="Escolha" options={options} error={errors.responsibleId} />
        <Input label="Vigência — início" type="date" value={f.effectiveFrom} onChange={(e) => set({ ...f, effectiveFrom: e.target.value })} />
        <Input label="Vigência — fim" type="date" value={f.effectiveTo} onChange={(e) => set({ ...f, effectiveTo: e.target.value })} />
      </div>
      <Textarea label="Objeto / escopo" rows={3} value={f.scope} onChange={(e) => set({ ...f, scope: e.target.value })} hint="Informação essencial: o contrato não é aprovado sem objeto definido." />
      {f.kind === 'honorarios' && (
        <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <legend className="px-1 text-sm font-medium">Honorários</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Modalidade" value={fee.modality} onChange={(e) => setFee({ modality: e.target.value })} options={['fixo', 'parcelado', 'exito', 'hora', 'misto'].map((k) => ({ value: k, label: label(k) }))} />
            {['fixo', 'parcelado', 'misto'].includes(fee.modality) && <Input label="Valor total (R$)" inputMode="decimal" value={fee.total} onChange={(e) => setFee({ total: e.target.value })} placeholder="3.000,00" />}
            {['parcelado', 'misto'].includes(fee.modality) && <Input label="Parcelas" type="number" min={1} max={120} value={fee.installments} onChange={(e) => setFee({ installments: e.target.value })} />}
            {['fixo', 'parcelado', 'misto'].includes(fee.modality) && <Input label="1º vencimento" type="date" value={fee.firstDueDate} onChange={(e) => setFee({ firstDueDate: e.target.value })} />}
            {['exito', 'misto'].includes(fee.modality) && <Input label="Êxito (%)" inputMode="decimal" value={fee.successPercent} onChange={(e) => setFee({ successPercent: e.target.value })} />}
            {['exito', 'misto'].includes(fee.modality) && <Input label="Evento que gera o êxito" value={fee.successTrigger} onChange={(e) => setFee({ successTrigger: e.target.value })} placeholder="Trânsito em julgado favorável" />}
            {fee.modality === 'hora' && <Input label="Valor da hora (R$)" inputMode="decimal" value={fee.hourlyRate} onChange={(e) => setFee({ hourlyRate: e.target.value })} />}
          </div>
          <p className="text-xs text-slate-500">As parcelas só viram contas a receber depois do contrato assinado e de confirmação no financeiro. Êxito só é cobrado após confirmação do evento.</p>
        </fieldset>
      )}
      <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
        <legend className="px-1 text-sm font-medium">Assinatura</legend>
        <Select label="Nível de assinatura" value={f.signatureLevel} onChange={(e) => set({ ...f, signatureLevel: e.target.value })} options={LEVELS.map((k) => ({ value: k, label: label(k) }))} hint={LEVEL_HELP[f.signatureLevel]} />
        {f.signers.map((s, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-5">
            <Input label={`Signatário ${i + 1}`} value={s.name} onChange={(e) => setSigner(i, { name: e.target.value })} />
            <Input label="E-mail" type="email" value={s.email} onChange={(e) => setSigner(i, { email: e.target.value })} />
            <Input label={f.signatureLevel === 'simples' ? 'CPF (opcional)' : 'CPF'} value={s.cpf} onChange={(e) => setSigner(i, { cpf: e.target.value })} />
            <Input label="Celular" value={s.phone} onChange={(e) => setSigner(i, { phone: e.target.value })} />
            <div className="flex items-end gap-2"><Input label="Papel" value={s.role} onChange={(e) => setSigner(i, { role: e.target.value })} />
              {f.signers.length > 1 && <Button size="sm" variant="ghost" onClick={() => set({ ...f, signers: f.signers.filter((_, j) => j !== i) })} aria-label={`Remover signatário ${i + 1}`}>×</Button>}</div>
          </div>
        ))}
        <Button size="sm" variant="secondary" onClick={() => set({ ...f, signers: [...f.signers, { name: '', email: '', cpf: '', phone: '', role: '' }] })}>+ Signatário</Button>
      </fieldset>
    </div>
  );
}
