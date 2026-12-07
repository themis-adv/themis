'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { api, ApiError } from '@/lib/api';

function Verify() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<'loading' | 'ok' | 'erro'>('loading');
  const [msg, setMsg] = useState('');
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current || !token) return;
    ran.current = true;
    api('/auth/verify-email', { body: { token } }).then(() => setState('ok')).catch((e: ApiError) => { setState('erro'); setMsg(e.message); });
  }, [token]);
  return (
    <AuthCard title="Confirmação de e-mail">
      {!token && <Notice tone="erro">Link incompleto.</Notice>}
      {token && state === 'loading' && <p className="text-sm text-slate-600" role="status">Confirmando…</p>}
      {state === 'ok' && <><Notice tone="ok">E-mail confirmado e escritório criado.</Notice><Link href="/entrar?verificado=1" className="text-action hover:underline">Entrar</Link></>}
      {state === 'erro' && <><Notice tone="erro">{msg}</Notice><Link href="/entrar" className="text-action hover:underline">Ir para o login e reenviar o link</Link></>}
    </AuthCard>
  );
}
export default function Page() { return <Suspense><Verify /></Suspense>; }
