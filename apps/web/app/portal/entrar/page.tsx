'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Input, Select } from '@/components/ui';
import { api } from '@/lib/api';

// 16.01 Acesso do cliente ao portal (conta separada da equipe do escritório).
export default function PortalLogin() {
  const router = useRouter();
  const [f, setF] = useState({ email: '', password: '', orgId: '' });
  const [orgs, setOrgs] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return (
    <AuthCard title="Portal do cliente" subtitle="Acompanhe seus processos, envie documentos e fale com o escritório."
      footer={<>É da equipe do escritório? <Link href="/entrar" className="text-action hover:underline">Entrar no THEMIS</Link></>}>
      {error && <Notice tone="erro">{error}</Notice>}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setLoading(true); setError(null);
        try {
          const r = await api('/portal/login', { body: { email: f.email, password: f.password, ...(f.orgId ? { orgId: f.orgId } : {}) } });
          if (r.chooseOrg) { setOrgs(r.chooseOrg); setF((x) => ({ ...x, orgId: r.chooseOrg[0]?.id ?? '' })); return; }
          router.push('/portal');
        } catch (err) { setError((err as Error).message); } finally { setLoading(false); }
      }}>
        <Input label="E-mail" type="email" autoComplete="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Input label="Senha" type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        {orgs && <Select label="Escritório" hint="Você tem acesso ao portal de mais de um escritório." value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value })} options={orgs.map((o) => ({ value: o.id, label: o.name }))} />}
        <div className="flex justify-end"><Link href="/portal/recuperar" className="text-sm text-action hover:underline">Esqueci a senha</Link></div>
        <Button type="submit" loading={loading} className="w-full">Entrar</Button>
      </form>
    </AuthCard>
  );
}
