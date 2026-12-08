'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useMembers } from '@/components/members';
import { DocHtml } from '@/components/rich-editor';
import { Button, Card, ErrorBox, Input, Loading, PageHeader, Select, useApi, useToast } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

// 13.04 Minuta a partir de modelo: dados obrigatórios conferidos antes; revisão humana depois.
export default function NewDraft() {
  const tpls = useApi<any[]>('/document-templates');
  const { options } = useMembers();
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState({ templateId: '', title: '', contactId: '', lawyerId: '' });
  const [values, setValues] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refs = () => ({ contactId: f.contactId || null, lawyerId: f.lawyerId || null, values: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) });
  const check = async () => {
    setBusy(true);
    try {
      const r = await api(`/document-templates/${f.templateId}/preview`, { body: refs() });
      setMissing(r.ok ? [] : r.missing);
      setPreview(r.ok ? r.html : null);
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  const create = async () => {
    setBusy(true);
    try {
      const d = await api('/documents/drafts', { body: { ...refs(), templateId: f.templateId, title: f.title } });
      toast('Minuta criada — envie para revisão quando estiver pronta');
      router.push(`/documentos/${d.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.body?.missing) setMissing(e.body.missing);
      toast((e as Error).message, 'erro');
    } finally { setBusy(false); }
  };
  if (tpls.loading) return <Loading />;
  if (tpls.error) return <ErrorBox error={tpls.error} />;
  return (
    <>
      <PageHeader back={{ href: '/documentos', label: 'Documentos' }} title="Nova minuta a partir de modelo" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Dados">
          <div className="space-y-3">
            <Select label="Modelo" required value={f.templateId} onChange={(e) => { setF({ ...f, templateId: e.target.value }); setPreview(null); setMissing([]); }} placeholder="Escolha" options={(tpls.data ?? []).map((t) => ({ value: t.id, label: `${t.name} (v${t.version})` }))} />
            <Input label="Título da minuta" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <ContactPicker label="Cliente" value={f.contactId} onChange={(id) => setF({ ...f, contactId: id })} />
            <Select label="Advogado responsável" value={f.lawyerId} onChange={(e) => setF({ ...f, lawyerId: e.target.value })} placeholder="—" options={options} />
            {missing.length > 0 && (
              <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
                <p className="font-medium text-amber-900">Faltam dados para gerar a minuta:</p>
                <div className="mt-2 space-y-2">{missing.map((m) => <Input key={m} label={`{${m}}`} value={values[m] ?? ''} onChange={(e) => setValues({ ...values, [m]: e.target.value })} hint={m.startsWith('cliente.') ? 'Ou complete o cadastro do cliente' : undefined} />)}</div>
              </div>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" loading={busy} disabled={!f.templateId} onClick={check}>Conferir dados e pré-visualizar</Button>
              <Button loading={busy} disabled={!f.templateId || f.title.trim().length < 2} onClick={create}>Gerar minuta</Button>
            </div>
          </div>
        </Card>
        <Card title="Pré-visualização">{preview ? <DocHtml html={preview} /> : <p className="text-sm text-slate-500">Confira os dados para ver o texto com as variáveis preenchidas.</p>}</Card>
      </div>
    </>
  );
}
