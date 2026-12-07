'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function Login() {
  const router = useRouter();
  const sp = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [resent, setResent] = useState(false);
  const next = sp.get('voltar') ?? '/painel';
  return (
    <AuthCard title="Entrar" subtitle="Acesse o seu escritório." footer={<>Ainda não tem conta? <Link href="/criar-conta" className="text-action hover:underline">Criar conta</Link></>}>
      {sp.get('verificado') && <Notice tone="ok">E-mail confirmado. Entre para continuar.</Notice>}
      {sp.get('redefinida') && <Notice tone="ok">Senha redefinida. Entre com a nova senha.</Notice>}
      {error && (
        <Notice tone="erro">
          {error.message}
          {error.body?.code === 'EMAIL_NOT_VERIFIED' && (
            <> {resent ? 'Link reenviado.' : <button className="underline" onClick={async () => { await api('/auth/resend-verification', { body: { email } }); setResent(true); }}>Reenviar link</button>}</>
          )}
        </Notice>
      )}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setLoading(true); setError(null);
        try {
          const r = await api('/auth/login', { body: { email, password } });
          router.push(r.mfaRequired ? `/entrar/verificacao?voltar=${encodeURIComponent(next)}` : next);
        } catch (err) { setError(err as ApiError); } finally { setLoading(false); }
      }}>
        <Input label="E-mail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label="Senha" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="flex justify-end"><Link href="/recuperar-senha" className="text-sm text-action hover:underline">Esqueci a senha</Link></div>
        <Button type="submit" loading={loading} className="w-full">Entrar</Button>
      </form>
    </AuthCard>
  );
}
export default function Page() { return <Suspense><Login /></Suspense>; }
