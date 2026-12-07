/**
 * Dados de DEMONSTRAÇÃO (fictícios). Tudo é identificado como demonstração:
 * - escritório "Escritório Demonstração (dados fictícios)";
 * - nomes com o sufixo "(demo)" e observação "Dado fictício de demonstração";
 * - processos com números CNJ sintéticos (válidos no dígito verificador, mas inexistentes) e SEM monitoramento.
 * Usa os próprios serviços da aplicação, então a auditoria e o RLS valem também aqui.
 *
 * Uso: pnpm --filter @themis/api db:seed   (recusa rodar em produção sem SEED_DEMO=1)
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { cnjCheckDigits } from '../src/common/br-docs';
import { OrgContext } from '../src/common/auth-context';
import { DbService } from '../src/common/db.service';
import { DEFAULT_ROLES } from '../src/common/permissions';
import { ContactsService } from '../src/contacts/contacts.service';
import { CasesService } from '../src/cases/cases.service';
import { CrmService } from '../src/crm/crm.service';
import { ProcessesService } from '../src/processes/processes.service';

const DEMO_EMAIL = process.env.SEED_EMAIL ?? 'demo@themis.local';
const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? 'Demonstracao2026';
const NOTE = 'Dado fictício de demonstração.';

function cpf(base9: string) {
  const d = base9.split('').map(Number);
  const dv = (arr: number[]) => { const s = arr.reduce((acc, n, i) => acc + n * (arr.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  d.push(dv(d)); d.push(dv(d));
  return d.join('');
}
function cnj(seq: number, year: string, j: string, tr: string, origin: string) {
  const n = String(seq).padStart(7, '0');
  return `${n}${cnjCheckDigits(n, year, j, tr, origin)}${year}${j}${tr}${origin}`;
}

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.SEED_DEMO !== '1') throw new Error('Seed de demonstração bloqueado em produção (defina SEED_DEMO=1 para forçar).');
  process.env.ENABLE_WORKER = '0';
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const db = app.get(DbService);
  const auth = app.get(AuthService);
  if (await db.raw.user.findUnique({ where: { email: DEMO_EMAIL } })) {
    console.log(`Usuário ${DEMO_EMAIL} já existe; nada a fazer.`);
    await app.close();
    return;
  }
  const ip = { ip: '127.0.0.1', userAgent: 'seed' } as any;
  const user = await db.raw.user.create({ data: { email: DEMO_EMAIL, name: 'Ana Demonstração', passwordHash: await auth.hashPassword(DEMO_PASSWORD), emailVerifiedAt: new Date() } });
  const org = await db.system((tx) => auth.createOrganization(tx, 'Escritório Demonstração (dados fictícios)', user.id, ip));
  const admin = DEFAULT_ROLES.find((r) => r.key === 'admin')!;
  const a: OrgContext = { sessionId: 'seed', userId: user.id, email: DEMO_EMAIL, name: user.name, orgId: org.id, roleKey: 'admin', permissions: admin.permissions, teamIds: [], ip: '127.0.0.1' };

  const contacts = app.get(ContactsService);
  const cases = app.get(CasesService);
  const crm = app.get(CrmService);
  const processes = app.get(ProcessesService);

  const maria = await contacts.create(a, { kind: 'PF', name: 'Maria Silva (demo)', document: cpf('123456789'), email: 'maria.demo@example.test', phone: '(11) 90000-0001', isClient: true, birthDate: '1980-05-12', birthdayReminder: true, notes: NOTE });
  const joao = await contacts.create(a, { kind: 'PF', name: 'João Pereira (demo)', document: cpf('987654321'), email: 'joao.demo@example.test', isClient: true, notes: NOTE });
  const empresa = await contacts.create(a, { kind: 'PJ', name: 'Comércio Exemplo Ltda. (demo)', email: 'contato@empresa-demo.example.test', notes: NOTE });
  await contacts.create(a, { kind: 'PF', name: 'Carla Testemunha (demo)', phone: '(11) 90000-0004', notes: NOTE });

  const c1 = await cases.create(a, { title: 'Cobrança de indenização (demo)', clientId: maria.id, area: 'Cível', objective: 'Ressarcimento de danos materiais. ' + NOTE, responsibleId: user.id, tags: ['demo'] });
  const p1 = await processes.judicialize(a, c1.id, { cnj: cnj(1234, '2025', '8', '26', '0100'), court: 'TJSP', organ: 'Vara Cível (fictícia)', className: 'Procedimento Comum Cível', subject: 'Indenização por dano material', phase: 'Conhecimento', area: 'Cível', responsibleId: user.id, tags: ['demo'] } as any);
  await processes.addParty(a, p1.id, { contactId: empresa.id, role: 'parte_contraria', pole: 'passivo' });
  await processes.addManualMovement(a, p1.id, { occurredAt: '2025-03-10', description: 'Distribuição (andamento fictício de demonstração).' });
  await processes.addManualMovement(a, p1.id, { occurredAt: '2025-04-02', description: 'Citação expedida (andamento fictício de demonstração).' });

  await cases.create(a, { title: 'Consultoria contratual (demo, extrajudicial)', clientId: joao.id, area: 'Empresarial', description: NOTE, responsibleId: user.id, tags: ['demo'] });
  await processes.create(a, { cnj: cnj(5678, '2024', '5', '02', '0001'), court: 'TRT2', className: 'Ação Trabalhista - Rito Ordinário', area: 'Trabalhista', responsibleId: user.id, secret: true, tags: ['demo'] } as any);

  const lead = await crm.createLead(a, { name: 'Pedro Interessado (demo)', email: 'pedro.demo@example.test', source: 'indicacao', area: 'Família', story: NOTE, ownerId: user.id, nextAction: 'Ligar para agendar consulta', nextActionAt: new Date(Date.now() + 2 * 86_400_000) } as any);
  await crm.createAttendance(a, { leadId: lead.id, professionalId: user.id, scheduledAt: new Date(Date.now() + 86_400_000), modality: 'video', paid: false, summary: NOTE } as any);

  console.log(`Demonstração criada. Entrar com ${DEMO_EMAIL} / ${DEMO_PASSWORD} (dados fictícios).`);
  await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
