'use client';

import { Folder, FolderOpen, Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useSession } from '@/components/session';
import { Badge, Button, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Pagination, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { CATEGORIES, REVIEW_TONE } from '@/components/doc-shared';
import { api, fmtDate, label } from '@/lib/api';



export default function DocumentsPage() {
  return <Suspense fallback={<Loading />}><Documents /></Suspense>;
}

function Documents() {
  const sp = useSearchParams();
  const [tab, setTab] = useState(sp.get('tab') ?? 'biblioteca');
  return (
    <>
      <PageHeader title="Documentos" subtitle="Biblioteca com versões imutáveis, modelos com variáveis e minutas com revisão humana." />
      <Tabs tabs={[{ key: 'biblioteca', label: 'Biblioteca' }, { key: 'minutas', label: 'Minutas em revisão' }, { key: 'modelos', label: 'Modelos' }, { key: 'links', label: 'Links compartilhados' }]} value={tab} onChange={setTab} />
      <div className="mt-4">
        {tab === 'biblioteca' && <Library />}
        {tab === 'minutas' && <Drafts />}
        {tab === 'modelos' && <Templates />}
        {tab === 'links' && <Shares />}
      </div>
    </>
  );
}

function Library() {
  const { can } = useSession();
  const [folder, setFolder] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const folders = useApi<any[]>('/documents/folders');
  const params = new URLSearchParams({ page: String(page), pageSize: '25', ...(query ? { q: query } : {}), ...(category ? { category } : {}), ...(folder ? { folderId: folder } : query ? {} : { root: 'true' }) });
  const list = useApi(`/documents?${params}`);
  const [upOpen, setUpOpen] = useState(false);
  const [newFolder, setNewFolder] = useState(false);
  const tree = (parent: string | null, depth = 0): React.ReactNode => (folders.data ?? []).filter((f) => f.parentId === parent).map((f) => (
    <li key={f.id}>
      <button type="button" onClick={() => { setFolder(f.id); setPage(1); }} aria-current={folder === f.id ? 'true' : undefined}
        className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm ${folder === f.id ? 'bg-slate-100 font-medium dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-900'}`} style={{ paddingLeft: 8 + depth * 14 }}>
        {folder === f.id ? <FolderOpen className="h-4 w-4" aria-hidden /> : <Folder className="h-4 w-4" aria-hidden />}{f.name}
      </button>
      <ul>{tree(f.id, depth + 1)}</ul>
    </li>
  ));
  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <nav aria-label="Pastas" className="space-y-2">
        <button type="button" onClick={() => { setFolder(null); setPage(1); }} className={`w-full rounded px-2 py-1 text-left text-sm ${!folder ? 'bg-slate-100 font-medium dark:bg-slate-800' : ''}`}>Sem pasta (raiz)</button>
        {folders.loading ? <Loading /> : <ul>{tree(null)}</ul>}
        {can('documentos', 'create') && <Button size="sm" variant="ghost" onClick={() => setNewFolder(true)}>+ Nova pasta</Button>}
      </nav>
      <div className="space-y-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setQuery(q); setPage(1); }}>
          <div className="min-w-[240px] flex-1"><Input label="Buscar por título, etiqueta ou conteúdo" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Select label="Categoria" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} placeholder="Todas" options={CATEGORIES.map((c) => ({ value: c, label: label(c) }))} />
          <Button type="submit" variant="secondary">Buscar</Button>
          {can('documentos', 'create') && <Button type="button" onClick={() => setUpOpen(true)}>Enviar arquivo</Button>}
          {can('documentos', 'create') && <Link href="/documentos/nova-minuta" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">Nova minuta de modelo</Link>}
        </form>
        {query && <p className="text-xs text-slate-500">Buscando em todas as pastas que você pode ver. Documentos sigilosos só aparecem para quem tem acesso.</p>}
        {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data.rows.length ? (
          <Empty title="Nenhum documento aqui">Envie um arquivo ou gere uma minuta a partir de um modelo.</Empty>
        ) : (
          <>
            <Table head={['Documento', 'Categoria', 'Versão', 'Situação', 'Atualizado']}>
              {list.data.rows.map((d: any) => (
                <tr key={d.id}>
                  <td><Link className="font-medium text-action hover:underline" href={`/documentos/${d.id}`}>{d.title}</Link> {d.restricted && <Lock className="inline h-3 w-3" aria-label="Sigiloso" />}
                    <div className="text-xs text-slate-500">{d.tags?.map((t: string) => `#${t}`).join(' ')}</div></td>
                  <td>{label(d.category)}</td>
                  <td>v{d.currentVersion}</td>
                  <td className="space-x-1">{d.kind === 'minuta' && <Badge tone={REVIEW_TONE[d.reviewStatus]}>{label(d.reviewStatus)}</Badge>}{d.isEvidence && <Badge tone="blue">Prova</Badge>}{d.source === 'cliente' && <Badge tone="atencao">Enviado pelo cliente</Badge>}{d.status === 'arquivado' && <Badge>Arquivado</Badge>}</td>
                  <td>{fmtDate(d.updatedAt, true)}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
          </>
        )}
      </div>
      <UploadModal open={upOpen} onClose={() => setUpOpen(false)} folderId={folder} folders={folders.data ?? []} onDone={() => { setUpOpen(false); list.reload(); }} />
      <FolderModal open={newFolder} onClose={() => setNewFolder(false)} parentId={folder} onDone={() => { setNewFolder(false); folders.reload(); }} />
    </div>
  );
}

function FolderModal({ open, onClose, parentId, onDone }: { open: boolean; onClose: () => void; parentId: string | null; onDone: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async () => {
    setBusy(true);
    try { await api('/documents/folders', { body: { name, parentId } }); toast('Pasta criada'); setName(''); onDone(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={parentId ? 'Nova subpasta' : 'Nova pasta'} footer={<Button loading={busy} onClick={save} disabled={!name.trim()}>Criar</Button>}>
      <Input label="Nome" value={name} onChange={(e) => setName(e.target.value)} required />
    </Modal>
  );
}

function UploadModal({ open, onClose, folderId, folders, onDone }: { open: boolean; onClose: () => void; folderId: string | null; folders: any[]; onDone: () => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ title: '', folderId: folderId ?? '', category: '', tags: '', contactId: '', isEvidence: false, restricted: false, clientVisible: false });
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const fl = file.current?.files?.[0];
    if (!fl) { toast('Escolha um arquivo', 'erro'); return; }
    const form = new FormData();
    form.append('file', fl);
    Object.entries({ ...f, folderId: f.folderId || folderId || '' }).forEach(([k, v]) => form.append(k, String(v)));
    setBusy(true);
    try {
      const r = await api('/documents', { form });
      toast(r.scanStatus === 'nao_verificado' ? 'Arquivo enviado (antivírus não configurado: marcado como não verificado)' : 'Arquivo enviado e verificado');
      onDone();
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Enviar arquivo" footer={<Button loading={busy} onClick={send}>Enviar</Button>}>
      <div className="space-y-3">
        <div><label className="block text-sm font-medium" htmlFor="doc-file">Arquivo <span className="text-critical" aria-hidden>*</span></label>
          <input id="doc-file" ref={file} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.odt,.txt" className="mt-1 block text-sm" />
          <p className="text-xs text-slate-500">PDF, imagem, DOCX, XLSX, ODT ou TXT. O conteúdo é conferido (não basta a extensão).</p></div>
        <Input label="Título" hint="Se vazio, usa o nome do arquivo" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Select label="Pasta" value={f.folderId} onChange={(e) => setF({ ...f, folderId: e.target.value })} placeholder="Sem pasta" options={folders.map((x) => ({ value: x.id, label: x.name }))} />
        <Select label="Categoria" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="—" options={CATEGORIES.map((c) => ({ value: c, label: label(c) }))} />
        <Input label="Etiquetas" hint="Separadas por vírgula" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
        <ContactPicker label="Cliente/contato vinculado" value={f.contactId} onChange={(id) => setF({ ...f, contactId: id })} />
        <Checkbox label="É prova (não pode ser sobrescrita; novas versões preservam as anteriores)" checked={f.isEvidence} onChange={(e) => setF({ ...f, isEvidence: e.target.checked })} />
        <Checkbox label="Sigiloso (só você e pessoas autorizadas)" checked={f.restricted} onChange={(e) => setF({ ...f, restricted: e.target.checked })} />
        <Checkbox label="Pode ser compartilhado com o cliente" checked={f.clientVisible} onChange={(e) => setF({ ...f, clientVisible: e.target.checked })} />
      </div>
    </Modal>
  );
}

function Drafts() {
  const r = useApi('/documents?kind=minuta&reviewStatus=em_revisao&pageSize=100');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  if (!r.data.rows.length) return <Empty title="Nenhuma minuta aguardando revisão" />;
  return (
    <Table head={['Minuta', 'Versão', 'Atualizada']}>{r.data.rows.map((d: any) => (
      <tr key={d.id}><td><Link className="text-action hover:underline" href={`/documentos/${d.id}`}>{d.title}</Link></td><td>v{d.currentVersion}</td><td>{fmtDate(d.updatedAt, true)}</td></tr>
    ))}</Table>
  );
}

function Templates() {
  const { can } = useSession();
  const router = useRouter();
  const r = useApi<any[]>('/document-templates');
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const importDocx = async (fl: File) => {
    const form = new FormData();
    form.append('file', fl);
    try {
      const x = await api('/document-templates/import-docx', { form });
      sessionStorage.setItem('themis:tpl-import', JSON.stringify({ name: fl.name.replace(/\.docx$/i, ''), body: x.html }));
      router.push('/documentos/modelos/novo?importado=1');
    } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <div className="space-y-4">
      {can('documentos', 'approve') && (
        <div className="flex gap-2">
          <Link href="/documentos/modelos/novo" className="rounded-lg bg-action px-4 py-2 text-sm font-medium text-white">Novo modelo</Link>
          <input ref={file} type="file" accept=".docx" className="sr-only" id="tpl-docx" onChange={(e) => e.target.files?.[0] && importDocx(e.target.files[0])} />
          <Button variant="secondary" onClick={() => file.current?.click()}>Importar de DOCX</Button>
        </div>
      )}
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data?.length ? <Empty title="Nenhum modelo" /> : (
        <Table head={['Modelo', 'Tipo', 'Versão', 'Variáveis exigidas']}>{r.data.map((t) => (
          <tr key={t.id}><td><Link className="text-action hover:underline" href={`/documentos/modelos/${t.id}`}>{t.name}</Link></td><td>{label(t.kind)}</td><td>v{t.version}</td><td className="text-xs">{t.requiredVars.join(', ')}</td></tr>
        ))}</Table>
      )}
      <p className="text-xs text-slate-500">Alterar um modelo cria nova versão; minutas já geradas não mudam. Variáveis usam o formato {'{cliente.nome}'}; dados ausentes bloqueiam a geração.</p>
    </div>
  );
}

function Shares() {
  const r = useApi<any[]>('/shares');
  const toast = useToast();
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  if (!r.data?.length) return <Empty title="Nenhum link criado">Crie links a partir da página de um documento.</Empty>;
  const revoke = async (id: string) => { try { await api(`/shares/${id}/revoke`, { method: 'POST' }); toast('Link revogado'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } };
  return (
    <Table head={['Link', 'Documentos', 'Expira', 'Situação', 'Acessos', '']}>{r.data.map((s) => {
      const active = !s.revokedAt && new Date(s.expiresAt) > new Date();
      return (
        <tr key={s.id}><td>{s.title}{s.recipientEmail && <div className="text-xs text-slate-500">{s.recipientEmail}</div>}</td><td>{s.documentIds.length}{s.allowUpload && ' · recebe arquivos'}</td>
          <td>{fmtDate(s.expiresAt, true)}</td><td><Badge tone={active ? 'green' : 'neutral'}>{s.revokedAt ? 'Revogado' : active ? 'Ativo' : 'Expirado'}</Badge></td>
          <td>{s._count?.events ?? s.events ?? '—'}</td><td>{active && <Button size="sm" variant="danger" onClick={() => revoke(s.id)}>Revogar</Button>}</td></tr>
      );
    })}</Table>
  );
}

