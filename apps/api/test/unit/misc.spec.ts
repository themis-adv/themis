import { auditHash, canonicalJson, maskChanges, toJsonValue } from '../../src/common/audit.service';
import { can, sanitizePermissions, DEFAULT_ROLES } from '../../src/common/permissions';
import { parseCsv } from '../../src/contacts/contacts.service';
import { decryptSecret, encryptSecret } from '../../src/common/crypto';

describe('Utilitários', () => {
  it('permissões: negado por padrão e sanitização', () => {
    const adv = DEFAULT_ROLES.find((r) => r.key === 'advogado')!.permissions;
    expect(can(adv, 'processos', 'create')).toBe(true);
    expect(can(adv, 'papeis', 'edit')).toBe(false);
    expect(can({}, 'dashboard', 'view')).toBe(false);
    expect(sanitizePermissions({ contatos: ['view', 'x'], foo: ['view'], crm: 'view' })).toEqual({ contatos: ['view'] });
  });

  it('auditoria mascara dados sensíveis', () => {
    expect(maskChanges({ name: 'A', password: 'x', nested: { document: '123', ok: 1 } })).toEqual({ name: 'A', password: '***', nested: { document: '***', ok: 1 } });
  });

  it('hash da auditoria independe da ordem das chaves e do tipo Date (como o jsonb devolve)', () => {
    const written = toJsonValue({ z: 1, a: { y: new Date('2026-01-02T03:04:05Z'), b: [2, { d: 1, c: 0 }] }, u: undefined });
    const fromDb = JSON.parse('{"a":{"b":[2,{"c":0,"d":1}],"y":"2026-01-02T03:04:05.000Z"},"z":1}');
    const e = { orgId: 'o', actorId: null, action: 'x', entityType: 't', createdAt: '2026-01-01T00:00:00.000Z' };
    expect(canonicalJson(written)).toBe(canonicalJson(fromDb));
    expect(auditHash('0', { ...e, changes: written })).toBe(auditHash('0', { ...e, changes: fromDb }));
  });

  it('CSV com ; aspas e quebras de linha', () => {
    const r = parseCsv('nome;email;obs\r\n"Silva; Ana";ana@x.com;"linha1\nlinha2"\r\nBeto;b@x.com;\r\n');
    expect(r.headers).toEqual(['nome', 'email', 'obs']);
    expect(r.rows).toEqual([{ nome: 'Silva; Ana', email: 'ana@x.com', obs: 'linha1\nlinha2' }, { nome: 'Beto', email: 'b@x.com', obs: '' }]);
    expect(parseCsv('a,b\n1,2').rows).toEqual([{ a: '1', b: '2' }]);
  });

  it('cofre de segredos: AES-GCM detecta adulteração', () => {
    const enc = encryptSecret('segredo');
    expect(decryptSecret(enc)).toBe('segredo');
    const parts = enc.split('.');
    parts[3] = Buffer.from('outro').toString('base64url');
    expect(() => decryptSecret(parts.join('.'))).toThrow();
  });
});
