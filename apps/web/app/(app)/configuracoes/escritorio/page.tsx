'use client';

import { useEffect, useState } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBox, fieldErrors, Input, Loading, PageHeader, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, fmtDoc } from '@/lib/api';

// 03.01 Dados do escritório, com versionamento
export default function OrgSettings() {
  const { can, reload } = useSession();
  const toast = useToast();
  const r = useApi('/org');
  const versions = useApi(can('configuracoes', 'view') ? '/org/versions' : null);
  const [f, setF] = useState<any>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!r.data) return;
    const o = r.data;
    setF({ name: o.name ?? '', legalName: o.legalName ?? '', cnpj: o.cnpj ? fmtDoc(o.cnpj) : '', oabSociety: o.oabSociety ?? '', address: { cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', ...(o.address ?? {}) },
      contacts: { email: '', telefone: '', site: '', ...(o.contacts ?? {}) }, documentFooter: o.documentFooter ?? '', defaultSignature: o.defaultSignature ?? '',
      urgencyRules: { criticalDays: 1, urgentDays: 3, attentionDays: 7, ...(o.urgencyRules ?? {}) } });
  }, [r.data]);
  if (r.loading || !f) return r.error ? <ErrorBox error={r.error} /> : <Loading />;
  const ro = !can('configuracoes', 'edit');
  const s = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const sa = (k: string) => (e: any) => setF({ ...f, address: { ...f.address, [k]: e.target.value } });
  const sc = (k: string) => (e: any) => setF({ ...f, contacts: { ...f.contacts, [k]: e.target.value } });
  const su = (k: string) => (e: any) => setF({ ...f, urgencyRules: { ...f.urgencyRules, [k]: Number(e.target.value) } });
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErrors({});
    const n = (v: string) => (v.trim() ? v.trim() : null);
    try {
      await api('/org', { method: 'PATCH', body: { name: f.name, legalName: n(f.legalName), cnpj: n(f.cnpj), oabSociety: n(f.oabSociety), address: f.address, contacts: f.contacts, documentFooter: n(f.documentFooter), defaultSignature: n(f.defaultSignature), urgencyRules: f.urgencyRules } });
      toast('Dados do escritório salvos'); r.reload(); versions.reload(); reload();
    } catch (err) { setErrors(fieldErrors(err)); toast((err as Error).message, 'erro'); } finally { setBusy(false); }
  }
  return (
    <>
      <PageHeader title="Escritório" subtitle="Dados cadastrais, endereço, contatos e regras de urgência. Cada alteração gera uma versão." />
      <form onSubmit={save} className="space-y-6">
        <fieldset disabled={ro} className="space-y-6">
          <Card title="Identificação"><div className="grid gap-4 sm:grid-cols-2">
            <Input label="Nome do escritório" required value={f.name} error={errors.name} onChange={s('name')} />
            <Input label="Razão social" value={f.legalName} onChange={s('legalName')} />
            <Input label="CNPJ" value={f.cnpj} error={errors.cnpj} onChange={s('cnpj')} />
            <Input label="Registro da sociedade na OAB" value={f.oabSociety} onChange={s('oabSociety')} />
          </div></Card>
          <Card title="Endereço"><div className="grid gap-4 sm:grid-cols-3">
            <Input label="CEP" value={f.address.cep} onChange={sa('cep')} /><div className="sm:col-span-2"><Input label="Logradouro" value={f.address.logradouro} onChange={sa('logradouro')} /></div>
            <Input label="Número" value={f.address.numero} onChange={sa('numero')} /><Input label="Complemento" value={f.address.complemento} onChange={sa('complemento')} /><Input label="Bairro" value={f.address.bairro} onChange={sa('bairro')} />
            <Input label="Cidade" value={f.address.cidade} onChange={sa('cidade')} /><Input label="UF" maxLength={2} value={f.address.uf} error={errors['address.uf']} onChange={(e) => sa('uf')({ target: { value: e.target.value.toUpperCase() } })} />
          </div></Card>
          <Card title="Contatos"><div className="grid gap-4 sm:grid-cols-3">
            <Input label="E-mail" type="email" value={f.contacts.email} error={errors['contacts.email']} onChange={sc('email')} /><Input label="Telefone" value={f.contacts.telefone} onChange={sc('telefone')} /><Input label="Site" value={f.contacts.site} onChange={sc('site')} />
          </div></Card>
          <Card title="Documentos"><div className="grid gap-4 sm:grid-cols-2">
            <Textarea label="Rodapé padrão de documentos" value={f.documentFooter} onChange={s('documentFooter')} /><Textarea label="Assinatura padrão" value={f.defaultSignature} onChange={s('defaultSignature')} />
          </div></Card>
          <Card title="Regras de urgência">
            <p className="mb-3 text-sm text-slate-600">Antecedência (em dias) para classificar itens no painel. Usadas pelos módulos de prazos e agenda (fase 3).</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label="Crítico (dias)" type="number" min={0} max={30} value={f.urgencyRules.criticalDays} onChange={su('criticalDays')} />
              <Input label="Urgente (dias)" type="number" min={0} max={60} value={f.urgencyRules.urgentDays} onChange={su('urgentDays')} />
              <Input label="Atenção (dias)" type="number" min={0} max={90} value={f.urgencyRules.attentionDays} onChange={su('attentionDays')} />
            </div>
          </Card>
        </fieldset>
        {!ro && <Button type="submit" loading={busy}>Salvar alterações</Button>}
      </form>
      {versions.data && <Card title="Versões anteriores" className="mt-6">
        {!versions.data.length ? <p className="text-sm text-slate-500">Nenhuma alteração registrada.</p> : (
          <Table head={['Substituída em', 'Nome', 'Razão social', 'CNPJ']}>{versions.data.map((v: any) => <tr key={v.id}><td>{fmtDate(v.createdAt, true)}</td><td>{v.data?.name ?? '—'}</td><td>{v.data?.legalName ?? '—'}</td><td>{v.data?.cnpj ? fmtDoc(v.data.cnpj) : '—'}</td></tr>)}</Table>
        )}
      </Card>}
    </>
  );
}
