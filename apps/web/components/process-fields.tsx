'use client';

import { useMembers } from './members';
import { Checkbox, Input, Select } from './ui';

export const blankProcess = (responsibleId: string) => ({
  cnj: '', nonCnj: false, nonCnjNumber: '', court: '', organ: '', className: '', subject: '', phase: '', area: '', claimValue: '',
  secret: false, visibility: 'PUBLIC', teamId: '', responsibleId, priority: 'normal', tags: '',
});

export function toProcessBody(f: ReturnType<typeof blankProcess>) {
  const n = (v: string) => (v.trim() ? v.trim() : null);
  return {
    cnj: f.nonCnj ? null : n(f.cnj), nonCnjNumber: f.nonCnj ? n(f.nonCnjNumber) : null,
    court: n(f.court), organ: n(f.organ), className: n(f.className), subject: n(f.subject), phase: n(f.phase), area: n(f.area),
    claimValueCents: f.claimValue ? Math.round(Number(f.claimValue.replace(/\./g, '').replace(',', '.')) * 100) : null,
    secret: f.secret, visibility: f.visibility, teamId: f.teamId || null, responsibleId: f.responsibleId, priority: f.priority,
    tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
  };
}

export function ProcessFields({ f, setF, errors, teams, hideNumber }: { f: any; setF: (x: any) => void; errors: Record<string, string>; teams: any[]; hideNumber?: boolean }) {
  const { options } = useMembers();
  const s = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {!hideNumber && <>
        <div className="sm:col-span-2"><Checkbox label="Processo sem número no padrão CNJ (exceção: administrativo, antigo, arbitral…)" checked={f.nonCnj} onChange={s('nonCnj')} /></div>
        {f.nonCnj ? <Input label="Número / identificação" required value={f.nonCnjNumber} error={errors.cnj} onChange={s('nonCnjNumber')} />
          : <Input label="Número CNJ" required placeholder="0000000-00.0000.0.00.0000" value={f.cnj} error={errors.cnj} hint="O dígito verificador é conferido." onChange={s('cnj')} />}
      </>}
      <Input label="Tribunal" placeholder="TJSP, TRT2, TRF3…" value={f.court} onChange={s('court')} />
      <Input label="Órgão julgador" value={f.organ} onChange={s('organ')} />
      <Input label="Classe" value={f.className} onChange={s('className')} />
      <Input label="Assunto" value={f.subject} onChange={s('subject')} />
      <Input label="Fase" placeholder="Conhecimento, recursal, execução…" value={f.phase} onChange={s('phase')} />
      <Input label="Área" value={f.area} onChange={s('area')} />
      <Input label="Valor da causa (R$)" inputMode="decimal" value={f.claimValue} onChange={s('claimValue')} />
      <Select label="Prioridade" value={f.priority} onChange={s('priority')} options={['baixa', 'normal', 'alta', 'urgente'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} />
      <Select label="Responsável" value={f.responsibleId} onChange={s('responsibleId')} options={options} />
      <Select label="Acesso" value={f.visibility} onChange={s('visibility')} options={[{ value: 'PUBLIC', label: 'Público interno' }, { value: 'PRIVATE', label: 'Privado' }, { value: 'TEAM', label: 'Equipe' }]} />
      {f.visibility === 'TEAM' && <Select label="Equipe" value={f.teamId} placeholder="Selecione" onChange={s('teamId')} options={teams.map((t) => ({ value: t.id, label: t.name }))} />}
      <Input label="Etiquetas" hint="Separe por vírgula" value={f.tags} onChange={s('tags')} />
      <div className="sm:col-span-2"><Checkbox label="Segredo de justiça (acesso restrito ao responsável, administradores e autorizados; vale para busca, exportação e relatórios)" checked={f.secret} onChange={s('secret')} /></div>
    </div>
  );
}
