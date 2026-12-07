'use client';

import { usePathname, useRouter } from 'next/navigation';
import { SessionProvider } from '@/components/session';
import { Shell } from '@/components/shell';
import { ToastProvider } from '@/components/ui';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <ToastProvider>
      <SessionProvider>
        {(me) => {
          if (!me.activeOrgId) {
            if (typeof window !== 'undefined') router.replace(me.organizations.length ? '/escritorios' : '/entrar');
            return null;
          }
          const org = me.organizations.find((o) => o.id === me.activeOrgId);
          if (org && !org.onboardingDoneAt && me.role === 'admin' && !path.startsWith('/onboarding') && typeof window !== 'undefined' && !sessionStorage.getItem('pular-onboarding')) {
            router.replace('/onboarding');
          }
          return <Shell>{children}</Shell>;
        }}
      </SessionProvider>
    </ToastProvider>
  );
}
