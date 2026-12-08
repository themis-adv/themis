'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { ContractData, ContractFields, emptyContract, toBody } from '@/components/contract-form';
import { RichEditor } from '@/components/rich-editor';
import { Button, Card, fieldErrors, Input, PageHeader, Select, Tabs, useApi, useToast } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function NewContract() {
  const sp = useSearchParams();
  const parentId = sp.get('pai');
  const relation = sp.get('tipo') as 'aditivo' | 'distrato' | null;
  const parent = useApi(parentId ? `/contracts/${parentId}` : null);
  const tpls = useApi<any[]>('/document-templates');
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState<ContractData>(emptyContract());
  const [source, setSource] = useState('modelo');
  const [templateId, setTemplateId] = useState('');
  const [html, setHtml] = useState('<p></p>');
  const [missing, setMissing] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const p = parent.data;
    if (p) setF((x) => ({ ...x, contactId: p.contactId, responsibleId: p.responsibleId, kind: p.kind, title: `${relation === 'distrato' ? 'Distrato' : 'Aditivo'} — ${p.title}` }));
  }, [parent.data, relation]);
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...toBody(f), ...(source === 'modelo' ? { templateId, values: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) } : { html }), ...(parentId ? { parentId, relation } : {}) };
      const c = await api('/contracts', { body });
      toast('Contrato criado como rascunho');
      router.push(`/contratos/${c.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.body?.missing) setMissing(e.body.missing);
      setErrors(fieldErrors(e));
      toast((e as Error).message, 'erro');
    } finally { setBusy(false); }
  };
  const kinds = relation ? [relation, 'contrato'] : ['contrato'];
  return (
    <>
      <PageHeader back={{ href: parentId ? `/contratos/${parentId}` : '/contratos', label: parentId ? 'Contrato original' : 'Contratos' }} title={relation ? `Novo ${relation}` : 'Novo contrato'} />
      <div className="space-y-6">
        <Card><ContractFields f={f} set={setF} errors={errors} /></Card>
        <Card title="Texto">
          <Tabs tabs={[{ key: 'modelo', label: 'A partir de modelo' }, { key: 'livre', label: 'Texto próprio' }]} value={source} onChange={setSource} />
          <div className="mt-3 space-y-3">
            {source === 'modelo' ? (
              <>
                <Select label="Modelo" value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="Escolha" options={(tpls.data ?? []).filter((t) => kinds.includes(t.kind)).map((t) => ({ value: t.id, label: `${t.name} (v${t.version})` }))} hint="Variáveis {contrato.*} e {honorarios.*} usam os dados acima." />
                {missing.map((m) => <Input key={m} label={`{${m}}`} value={values[m] ?? ''} onChange={(e) => setValues({ ...values, [m]: e.target.value })} />)}
              </>
            ) : <RichEditor label="Texto do contrato" value={html} onChange={setHtml} />}
          </div>
        </Card>
        <Button loading={busy} onClick={save} disabled={!f.contactId || !f.responsibleId || f.title.trim().length < 2 || (source === 'modelo' && !templateId)}>Criar rascunho</Button>
      </div>
    </>
  );
}
export default function Page() { return <Suspense><NewContract /></Suspense>; }
