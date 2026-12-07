'use client';
import { useApi } from './ui';
export function useMembers() {
  const r = useApi<{ members: { userId: string; name: string; status: string }[] }>('/members');
  const list = (r.data?.members ?? []).filter((m) => m.status === 'ACTIVE');
  return { members: list, options: list.map((m) => ({ value: m.userId, label: m.name })), name: (id?: string | null) => list.find((m) => m.userId === id)?.name ?? '—' };
}
