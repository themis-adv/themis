'use client';

import { useState } from 'react';
import { Badge, Button, Card, PageHeader, Select, Table, useToast } from '@/components/ui';
import { api } from '@/lib/api';

const FIELDS: Record<string, string> = { name: 'Nome *', kind: 'Tipo (PF/PJ)', document: 'CPF/CNPJ', email: 'E-mail', phone: 'Telefone', birthDate: 'Nascimento (dd/mm/aaaa)', isClient: 'É cliente (sim/não)', notes: 'Observações' };
const GUESS: Record<string, RegExp> = { name: /^nome|raz[aã]o/i, kind: /^tipo/i, document: /cpf|cnpj|documento/i, email: /e-?mail/i, phone: /telefone|celular|fone/i, birthDate: /nasc/i, isClient: /cliente/i, notes: /obs/i };

// Assistente de importação (04.06): arquivo → mapeamento → prévia com erros → confirmação
export default function Import() {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [head, setHead] = useState<{ headers: string[]; rows: number; sample: any[] } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const form = () => { const fd = new FormData(); fd.append('file', file!); fd.append('mapping', JSON.stringify(mapping)); return fd; };
  const step = result ? 4 : preview ? 3 : head ? 2 : 1;
  return (
    <>
      <PageHeader title="Importar contatos" back={{ href: '/contatos', label: 'Contatos' }} subtitle="CSV (separado por ; ou ,) ou XLSX, até 5.000 linhas. Linhas com o mesmo CPF/CNPJ (ou e-mail) atualizam o registro existente em vez de duplicar." />
      <ol className="mb-6 flex gap-2 text-xs">{['Arquivo', 'Colunas', 'Prévia', 'Resultado'].map((s, i) => <li key={s}><Badge tone={step === i + 1 ? 'blue' : 'neutral'}>{i + 1}. {s}</Badge></li>)}</ol>
      {step === 1 && (
        <Card>
          <label className="block text-sm font-medium" htmlFor="arq">Arquivo</label>
          <input id="arq" type="file" accept=".csv,.xlsx" className="mt-2 block text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <Button className="mt-4" disabled={!file} loading={busy} onClick={async () => {
            setBusy(true);
            try {
              const fd = new FormData(); fd.append('file', file!);
              const h = await api('/contacts/import/headers', { form: fd });
              setHead(h);
              setMapping(Object.fromEntries(Object.keys(FIELDS).map((f) => [f, h.headers.find((x: string) => GUESS[f].test(x)) ?? ''])));
            } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
          }}>Continuar</Button>
        </Card>
      )}
      {step === 2 && head && (
        <Card title={`${head.rows} linha(s) encontradas`}>
          <div className="grid gap-4 sm:grid-cols-2">
            {Object.entries(FIELDS).map(([f, l]) => (
              <Select key={f} label={l} value={mapping[f] ?? ''} placeholder="— não importar —" onChange={(e) => setMapping({ ...mapping, [f]: e.target.value })} options={head.headers.map((h) => ({ value: h, label: h }))} />
            ))}
          </div>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setHead(null)}>Voltar</Button>
            <Button disabled={!mapping.name} loading={busy} onClick={async () => { setBusy(true); try { setPreview(await api('/contacts/import/preview', { form: form() })); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); } }}>Validar</Button>
          </div>
        </Card>
      )}
      {step === 3 && preview && (
        <Card title="Prévia — nada foi gravado ainda">
          <p className="mb-4 text-sm">{preview.create} novo(s) · {preview.update} atualização(ões) · <strong className="text-critical">{preview.errors} com erro (serão ignorados)</strong></p>
          <Table head={['Linha', 'Ação', 'Nome', 'Documento', 'Erros']}>
            {[...preview.problems, ...preview.sample.filter((s: any) => !s.errors.length)].slice(0, 50).map((r: any) => (
              <tr key={r.line}><td>{r.line}</td><td>{r.action}</td><td>{r.data.name || '—'}</td><td>{r.data.document ?? '—'}</td><td className="text-critical">{r.errors.join('; ')}</td></tr>
            ))}
          </Table>
          <div className="mt-6 flex gap-2">
            <Button variant="secondary" onClick={() => setPreview(null)}>Ajustar colunas</Button>
            <Button loading={busy} disabled={!preview.create && !preview.update} onClick={async () => { setBusy(true); try { setResult(await api('/contacts/import/commit', { form: form() })); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); } }}>Confirmar importação</Button>
          </div>
        </Card>
      )}
      {step === 4 && <Card title="Importação concluída"><p className="text-sm">{result.created} criado(s), {result.updated} atualizado(s), {result.ignored} ignorado(s). O registro ficou na auditoria.</p></Card>}
    </>
  );
}
