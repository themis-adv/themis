'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { TEMPLATE_KINDS } from './doc-shared';
import { RichEditor } from './rich-editor';
import { useSession } from './session';
import { Badge, Button, Card, ErrorBox, Input, Loading, PageHeader, Select, useApi, useToast } from './ui';
import { api, ApiError, fmtDate, label } from '@/lib/api';

/** Criação/edição de modelo (13.03). Editar cria nova versão; versões antigas ficam no histórico. */
export function TemplateForm({ id }: { id?: string }) {
  const { can } = useSession();
  const t = useApi(id ? `/document-templates/${id}` : null);
  const vars = useApi('/document-templates/variables');
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState({ name: '', kind: 'peca', body: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (t.data) setF({ name: t.data.name, kind: t.data.kind, body: t.data.body });
    else if (!id) {
      const raw = sessionStorage.getItem('themis:tpl-import');
      if (raw) { sessionStorage.removeItem('themis:tpl-import'); const x = JSON.parse(raw); setF((p) => ({ ...p, name: x.name, body: x.body })); }
    }
  }, [t.data, id]);
  if (id && t.loading) return <Loading />;
  if (t.error) return <ErrorBox error={t.error} />;
  const editable = can('documentos', 'approve') && (!id || t.data?.active);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api(id ? `/document-templates/${id}` : '/document-templates', { method: id ? 'PUT' : 'POST', body: f });
      toast(id ? `Versão ${r.version} salva` : 'Modelo criado');
      router.push(`/documentos/modelos/${r.id}`);
    } catch (e) { toast(e instanceof ApiError && e.status === 409 ? 'Este modelo já tem versão mais nova. Abra a versão atual.' : (e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  const deactivate = async () => {
    if (!confirm('Desativar o modelo? Minutas já geradas continuam disponíveis.')) return;
    try { await api(`/document-templates/${id}/deactivate`, { method: 'POST' }); toast('Modelo desativado'); t.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <>
      <PageHeader back={{ href: '/documentos?tab=modelos', label: 'Modelos' }} title={id ? `${t.data.name} — v${t.data.version}` : 'Novo modelo'}
        subtitle={id && !t.data.active ? <Badge>Versão inativa</Badge> : undefined}
        actions={id && editable ? <Button variant="danger" onClick={deactivate}>Desativar</Button> : undefined} />
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <Card>
          <div className="space-y-3">
            <Input label="Nome" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!editable} />
            <Select label="Tipo" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} options={TEMPLATE_KINDS.map((k) => ({ value: k, label: label(k) }))} disabled={!editable} />
            <RichEditor label="Texto do modelo" value={f.body} onChange={(body) => setF((p) => ({ ...p, body }))} readOnly={!editable} />
            {id && t.data.unknown?.length > 0 && <p className="text-xs text-amber-800">Variáveis fora do catálogo (serão pedidas ao gerar): {t.data.unknown.join(', ')}</p>}
            {editable && <Button loading={busy} onClick={save} disabled={f.name.trim().length < 2 || !f.body.trim()}>{id ? 'Salvar como nova versão' : 'Criar modelo'}</Button>}
          </div>
        </Card>
        <div className="space-y-6">
          <Card title="Variáveis">
            {vars.loading ? <Loading /> : (
              <>
                <p className="mb-2 text-xs text-slate-500">{vars.data?.custom}</p>
                <ul className="max-h-[420px] space-y-1 overflow-auto text-xs">{vars.data?.variables.map((v: any) => (
                  <li key={v.key}><button type="button" className="text-left hover:underline" disabled={!editable} onClick={() => setF((p) => ({ ...p, body: `${p.body}<p>{${v.key}}</p>` }))}><code>{`{${v.key}}`}</code> — {v.label}</button></li>
                ))}</ul>
              </>
            )}
          </Card>
          {id && (
            <Card title="Histórico de versões">
              <ul className="space-y-1 text-sm">{t.data.history.map((h: any) => <li key={h.id}><a className="text-action hover:underline" href={`/documentos/modelos/${h.id}`}>v{h.version}</a> · {fmtDate(h.createdAt, true)} {h.active && <Badge tone="green">Atual</Badge>}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
