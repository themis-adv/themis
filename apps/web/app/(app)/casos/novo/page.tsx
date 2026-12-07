'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Button, Card, fieldErrors, Input, PageHeader, Select, Textarea, useApi, useToast } from '@/components/ui';
import { api } from '@/lib/api';

function NewCase() {
  const sp = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { me } = useSession();
  const { options } = useMembers();
  const teams = useApi('/teams');
  const [f, setF] = useState({ title: '', clientId: sp.get('clientId') ?? '', area: '', objective: '', description: '', responsibleId: me!.user.id, visibility: 'PUBLIC', teamId: '', tags: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  return (
    <>
      <PageHeader title="Novo caso" back={{ href: '/casos', label: 'Casos' }} subtitle="O número interno é gerado automaticamente; número CNJ não é exigido." />
      <form onSubmit={async (e) => {
        e.preventDefault(); setSaving(true); setErrors({});
        try {
          const c = await api('/cases', { body: { ...f, area: f.area || undefined, objective: f.objective || undefined, description: f.description || undefined, teamId: f.teamId || null, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean) } });
          toast(`Caso #${c.number} criado`); router.push(`/casos/${c.id}`);
        } catch (err) { setErrors(fieldErrors(err)); toast((err as Error).message, 'erro'); } finally { setSaving(false); }
      }}>
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Input label="Título" required value={f.title} error={errors.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
            <ContactPicker label="Cliente" required value={f.clientId} onChange={(id) => setF({ ...f, clientId: id })} />
            <Input label="Área" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} />
            <Select label="Responsável" value={f.responsibleId} onChange={(e) => setF({ ...f, responsibleId: e.target.value })} options={options} />
            <Select label="Acesso" value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value })} hint="Privado: só responsável, administradores e pessoas autorizadas."
              options={[{ value: 'PUBLIC', label: 'Público interno' }, { value: 'PRIVATE', label: 'Privado' }, { value: 'TEAM', label: 'Equipe' }]} />
            {f.visibility === 'TEAM' && <Select label="Equipe" required value={f.teamId} placeholder="Selecione" onChange={(e) => setF({ ...f, teamId: e.target.value })} options={(teams.data ?? []).map((t: any) => ({ value: t.id, label: t.name }))} />}
            <Input label="Etiquetas" hint="Separe por vírgula" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
            <div className="sm:col-span-2"><Textarea label="Objetivo" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></div>
            <div className="sm:col-span-2"><Textarea label="Descrição" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          </div>
          {errors.clientId && <p className="mt-2 text-xs text-critical">Selecione o cliente</p>}
          <div className="mt-6 flex justify-end"><Button type="submit" loading={saving} disabled={!f.clientId}>Criar caso</Button></div>
        </Card>
      </form>
    </>
  );
}
export default function Page() { return <Suspense><NewCase /></Suspense>; }
