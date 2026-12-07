'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Button, Card, Checkbox, fieldErrors, Input, Select, Textarea, useToast } from './ui';

export function ContactForm({ initial }: { initial?: any }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState({
    kind: initial?.kind ?? 'PF', name: initial?.name ?? '', document: initial?.document ?? '', email: initial?.email ?? '', phone: initial?.phone ?? '',
    birthDate: initial?.birthDate?.slice(0, 10) ?? '', representative: initial?.representative ?? '', notes: initial?.notes ?? '', isClient: initial?.isClient ?? true,
    birthdayReminder: initial?.birthdayReminder ?? false, consentNotes: initial?.consentNotes ?? '',
    address: { cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', ...(initial?.address ?? {}) },
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  const setA = (k: string, v: string) => setF({ ...f, address: { ...f.address, [k]: v } });
  return (
    <form onSubmit={async (e) => {
      e.preventDefault(); setSaving(true); setErrors({});
      const body = { ...f, document: f.document || null, email: f.email || null, phone: f.phone || null, birthDate: f.birthDate || null, representative: f.representative || null, notes: f.notes || null, consentNotes: f.consentNotes || null };
      try {
        const c = initial ? await api(`/contacts/${initial.id}`, { method: 'PATCH', body }) : await api('/contacts', { body });
        toast('Contato salvo'); router.push(`/contatos/${c.id}`);
      } catch (err) {
        const fe = fieldErrors(err);
        if ((err as ApiError).status === 409) fe.document = (err as ApiError).message;
        setErrors(fe); toast((err as Error).message, 'erro');
      } finally { setSaving(false); }
    }} className="space-y-6">
      <Card title="Identificação">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Tipo" value={f.kind} onChange={(e) => set('kind', e.target.value)} options={[{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }]} />
          <Input label={f.kind === 'PF' ? 'Nome completo' : 'Razão social'} required value={f.name} error={errors.name} onChange={(e) => set('name', e.target.value)} />
          <Input label={f.kind === 'PF' ? 'CPF' : 'CNPJ'} inputMode="numeric" value={f.document} error={errors.document} hint="Opcional. Validado e único no escritório." onChange={(e) => set('document', e.target.value)} />
          {f.kind === 'PF' ? <Input label="Data de nascimento" type="date" value={f.birthDate} error={errors.birthDate} onChange={(e) => set('birthDate', e.target.value)} />
            : <Input label="Representante legal" value={f.representative} onChange={(e) => set('representative', e.target.value)} />}
          <Input label="E-mail" type="email" value={f.email} error={errors.email} onChange={(e) => set('email', e.target.value)} />
          <Input label="Telefone" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
        </div>
        <div className="mt-4 space-y-2">
          <Checkbox label="É cliente do escritório" checked={f.isClient} onChange={(e) => set('isClient', e.target.checked)} />
          {f.kind === 'PF' && <Checkbox label="Lembrar do aniversário (aparece na central de urgências)" checked={f.birthdayReminder} onChange={(e) => set('birthdayReminder', e.target.checked)} />}
        </div>
      </Card>
      <Card title="Endereço (opcional)">
        <div className="grid gap-4 sm:grid-cols-6">
          <div className="sm:col-span-2"><Input label="CEP" value={f.address.cep} onChange={(e) => setA('cep', e.target.value)} /></div>
          <div className="sm:col-span-4"><Input label="Logradouro" value={f.address.logradouro} onChange={(e) => setA('logradouro', e.target.value)} /></div>
          <div className="sm:col-span-2"><Input label="Número" value={f.address.numero} onChange={(e) => setA('numero', e.target.value)} /></div>
          <div className="sm:col-span-4"><Input label="Complemento" value={f.address.complemento} onChange={(e) => setA('complemento', e.target.value)} /></div>
          <div className="sm:col-span-3"><Input label="Bairro" value={f.address.bairro} onChange={(e) => setA('bairro', e.target.value)} /></div>
          <div className="sm:col-span-2"><Input label="Cidade" value={f.address.cidade} onChange={(e) => setA('cidade', e.target.value)} /></div>
          <div className="sm:col-span-1"><Input label="UF" maxLength={2} value={f.address.uf} onChange={(e) => setA('uf', e.target.value.toUpperCase())} /></div>
        </div>
      </Card>
      <Card title="Observações e privacidade">
        <div className="space-y-4">
          <Textarea label="Observações" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
          <Input label="Base legal / consentimento" hint="Ex.: execução de contrato, exercício regular de direitos, consentimento para comunicações." value={f.consentNotes} onChange={(e) => set('consentNotes', e.target.value)} />
        </div>
      </Card>
      <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => router.back()}>Cancelar</Button><Button type="submit" loading={saving}>Salvar</Button></div>
    </form>
  );
}
