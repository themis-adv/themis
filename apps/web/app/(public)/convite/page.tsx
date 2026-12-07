'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Checkbox, fieldErrors, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function Invite() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const [info, setInfo] = useState<{ email: string; orgName: string; hasAccount: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', password: '', acceptTerms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  useEffect(() => { api(`/invites/${token}`).then(setInfo).catch((e: ApiError) => setError(e.message)); }, [token]);
  if (error && !info) return <AuthCard title="Convite"><Notice tone="erro">{error}</Notice></AuthCard>;
  if (!info) return <AuthCard title="Convite"><p className="text-sm" role="status">Carregando…</p></AuthCard>;
  const accept = async () => {
    setLoading(true); setError(null);
    try {
      if (info.hasAccount) {
        await api(`/invites/${token}/accept`, { method: 'POST' });
        router.push('/escritorios');
      } else {
        await api(`/invites/${token}/accept-new`, { body: f });
        router.push('/entrar');
      }
    } catch (e) {
      setErrors(fieldErrors(e));
      const err = e as ApiError;
      setError(err.status === 401 ? 'Entre com a conta do e-mail convidado e abra o link novamente.' : err.message);
    } finally { setLoading(false); }
  };
  return (
    <AuthCard title={`Convite: ${info.orgName}`} subtitle={`Para ${info.email}`}>
      {error && <Notice tone="erro">{error}</Notice>}
      {info.hasAccount ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Você já tem conta no THEMIS. Entre com {info.email} e aceite o convite.</p>
          <Button onClick={accept} loading={loading} className="w-full">Aceitar convite</Button>
          <Link href={`/entrar?voltar=${encodeURIComponent(`/convite?token=${token}`)}`} className="block text-center text-sm text-action hover:underline">Entrar com outra sessão</Link>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); accept(); }}>
          <Input label="Seu nome" required value={f.name} error={errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="Crie uma senha" type="password" autoComplete="new-password" required hint="Mínimo de 10 caracteres, com letras e números." value={f.password} error={errors.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <Checkbox label="Li e aceito os termos de uso e a política de privacidade." checked={f.acceptTerms} onChange={(e) => setF({ ...f, acceptTerms: e.target.checked })} />
          <Button type="submit" loading={loading} className="w-full">Aceitar e criar conta</Button>
        </form>
      )}
    </AuthCard>
  );
}
export default function Page() { return <Suspense><Invite /></Suspense>; }
