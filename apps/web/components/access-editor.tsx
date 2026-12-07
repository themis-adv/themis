'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { useMembers } from './members';
import { Button, Checkbox, useToast } from './ui';

/** Concessões explícitas de acesso (03.03). */
export function AccessEditor({ path, grants, onSaved, canEdit }: { path: string; grants: { userId: string }[]; onSaved: () => void; canEdit: boolean }) {
  const { members } = useMembers();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(grants.map((g) => g.userId));
  return (
    <div className="space-y-2">
      {members.map((m) => (
        <Checkbox key={m.userId} label={m.name} checked={sel.includes(m.userId)} disabled={!canEdit}
          onChange={(e) => setSel(e.target.checked ? [...sel, m.userId] : sel.filter((x) => x !== m.userId))} />
      ))}
      {canEdit && <Button className="mt-2" onClick={async () => { try { await api(path, { method: 'PUT', body: { userIds: sel } }); toast('Acesso atualizado'); onSaved(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Salvar acesso</Button>}
    </div>
  );
}
