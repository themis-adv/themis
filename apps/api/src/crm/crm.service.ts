import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService, diff } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CasesService } from '../cases/cases.service';

export const STAGES = ['novo', 'triagem', 'consulta', 'proposta', 'contratado', 'perdido'] as const;
export const SOURCES = ['indicacao', 'organico', 'espontaneo', 'redes_sociais', 'evento', 'outro'] as const;
// Transições permitidas no funil (05.02). Contratado/Perdido podem ser reabertos para triagem.
const TRANSITIONS: Record<string, string[]> = {
  novo: ['triagem', 'consulta', 'perdido'],
  triagem: ['novo', 'consulta', 'proposta', 'perdido'],
  consulta: ['triagem', 'proposta', 'contratado', 'perdido'],
  proposta: ['consulta', 'contratado', 'perdido'],
  contratado: ['triagem'],
  perdido: ['triagem'],
};

@Injectable()
export class CrmService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService, private cases: CasesService) {}

  private async assertMember(tx: Tx, a: OrgContext, userId?: string | null) {
    if (!userId) return;
    const m = await tx.membership.findFirst({ where: { organizationId: a.orgId, userId, status: 'ACTIVE' } });
    if (!m) throw new BadRequestException('Responsável não pertence ao escritório');
  }

  // ---------- Leads (05.01, 05.07) ----------

  listLeads(a: OrgContext, f: { q?: string; stage?: string; ownerId?: string; source?: string }) {
    return this.db.tenant(a, (tx) =>
      tx.lead.findMany({
        where: {
          stage: f.stage, ownerId: f.ownerId, source: f.source,
          ...(f.q ? { OR: [{ name: { contains: f.q, mode: 'insensitive' } }, { email: { contains: f.q, mode: 'insensitive' } }, { area: { contains: f.q, mode: 'insensitive' } }] } : {}),
        },
        orderBy: { updatedAt: 'desc' },
        take: 500,
      }));
  }

  getLead(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const lead = await tx.lead.findUnique({ where: { id } });
      if (!lead) throw new NotFoundException('Lead não encontrado');
      const [attendances, proposals, history] = await Promise.all([
        tx.attendance.findMany({ where: { leadId: id }, orderBy: { scheduledAt: 'desc' } }),
        tx.proposal.findMany({ where: { leadId: id }, orderBy: { version: 'desc' } }),
        tx.auditLog.findMany({ where: { entityType: 'lead', entityId: id }, orderBy: { seq: 'desc' }, take: 50 }),
      ]);
      return { lead, attendances, proposals, history: history.map((h) => ({ ...h, seq: h.seq.toString() })) };
    });
  }

  createLead(a: OrgContext, d: Prisma.LeadUncheckedCreateInput) {
    return this.db.tenant(a, async (tx) => {
      await this.assertMember(tx, a, d.ownerId);
      if (d.contactId && !(await tx.contact.findUnique({ where: { id: d.contactId } }))) throw new BadRequestException('Contato inválido');
      const lead = await tx.lead.create({ data: { ...d, organizationId: a.orgId, stage: 'novo' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lead.created', entityType: 'lead', entityId: lead.id, changes: { name: lead.name, source: lead.source }, ip: a.ip });
      if (lead.ownerId && lead.ownerId !== a.userId) {
        await this.notif.notify(tx, { orgId: a.orgId, userIds: [lead.ownerId], kind: 'lead', title: `Novo lead atribuído: ${lead.name}`, link: `/crm/leads/${lead.id}`, sourceType: 'lead', sourceId: lead.id, dedupKey: `lead-owner:${lead.id}:${lead.ownerId}` });
      }
      return lead;
    });
  }

  updateLead(a: OrgContext, id: string, d: Prisma.LeadUncheckedUpdateInput) {
    return this.db.tenant(a, async (tx) => {
      const before = await tx.lead.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Lead não encontrado');
      await this.assertMember(tx, a, d.ownerId as string | undefined);
      const lead = await tx.lead.update({ where: { id }, data: d });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lead.updated', entityType: 'lead', entityId: id, changes: diff(before, d as any), ip: a.ip });
      return lead;
    });
  }

  /** Movimenta o card no funil com registro de motivo (perda) e auditoria. */
  moveLead(a: OrgContext, id: string, stage: string, reason?: string) {
    return this.db.tenant(a, async (tx) => {
      const lead = await tx.lead.findUnique({ where: { id } });
      if (!lead) throw new NotFoundException('Lead não encontrado');
      if (lead.stage === stage) return lead;
      if (!TRANSITIONS[lead.stage]?.includes(stage)) throw new BadRequestException(`Transição não permitida: ${lead.stage} → ${stage}`);
      if (stage === 'perdido' && !reason?.trim()) throw new BadRequestException('Informe o motivo da perda');
      if (stage === 'contratado' && !lead.caseId) throw new BadRequestException('Converta o lead em caso para marcá-lo como contratado');
      const updated = await tx.lead.update({ where: { id }, data: { stage, lostReason: stage === 'perdido' ? reason!.trim() : null, stageChangedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lead.stage_changed', entityType: 'lead', entityId: id, changes: { de: lead.stage, para: stage, motivo: reason ?? null }, ip: a.ip });
      return updated;
    });
  }

  /**
   * Conversão em caso (05.05): cria ou reutiliza o contato (sem duplicar), cria o caso preservando origem,
   * vincula atendimentos e marca o lead como contratado.
   */
  convertLead(a: OrgContext, id: string, input: { contactId?: string; title: string; area?: string; responsibleId: string; description?: string }) {
    return this.db.tenant(a, async (tx) => {
      const lead = await tx.lead.findUnique({ where: { id } });
      if (!lead) throw new NotFoundException('Lead não encontrado');
      if (lead.caseId) throw new BadRequestException('Lead já convertido');
      let contactId = input.contactId ?? lead.contactId;
      if (!contactId && lead.email) contactId = (await tx.contact.findFirst({ where: { email: lead.email, mergedIntoId: null } }))?.id ?? null;
      if (!contactId) {
        const c = await tx.contact.create({ data: { organizationId: a.orgId, kind: 'PF', name: lead.name, email: lead.email, phone: lead.phone, isClient: true, createdById: a.userId } });
        contactId = c.id;
        await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.created', entityType: 'contact', entityId: c.id, changes: { origem: 'lead', leadId: id }, ip: a.ip });
      } else {
        await tx.contact.update({ where: { id: contactId }, data: { isClient: true } });
      }
      const created = await this.cases.createInTx(tx, a, {
        title: input.title, clientId: contactId, area: input.area ?? lead.area ?? undefined, responsibleId: input.responsibleId,
        description: input.description ?? lead.story ?? undefined, originLeadId: id,
      });
      await tx.attendance.updateMany({ where: { leadId: id, caseId: null }, data: { caseId: created.id, contactId } });
      await tx.lead.update({ where: { id }, data: { caseId: created.id, contactId, stage: 'contratado', stageChangedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lead.converted', entityType: 'lead', entityId: id, changes: { caseId: created.id, contactId, de: lead.stage }, ip: a.ip });
      return { caseId: created.id, contactId };
    });
  }

  // ---------- Atendimentos (05.03) ----------

  listAttendances(a: OrgContext, f: { from?: Date; to?: Date; professionalId?: string; contactId?: string }) {
    return this.db.tenant(a, (tx) =>
      tx.attendance.findMany({
        where: { scheduledAt: { gte: f.from, lte: f.to }, professionalId: f.professionalId, contactId: f.contactId },
        orderBy: { scheduledAt: 'desc' },
        take: 500,
      }).then((rows) => rows.map((r) => this.redact(a, r))));
  }

  /** Anotações sigilosas visíveis só ao profissional do atendimento e a administradores. */
  private redact<T extends { professionalId: string; confidentialNotes: string | null }>(a: OrgContext, r: T): T {
    if (r.professionalId === a.userId || a.roleKey === 'admin') return r;
    return { ...r, confidentialNotes: r.confidentialNotes ? '[restrito ao profissional responsável]' : null };
  }

  createAttendance(a: OrgContext, d: Prisma.AttendanceUncheckedCreateInput) {
    return this.db.tenant(a, async (tx) => {
      await this.assertMember(tx, a, d.professionalId);
      if (!d.contactId && !d.leadId) throw new BadRequestException('Vincule o atendimento a um contato ou lead');
      if (d.paid && !d.amountCents) throw new BadRequestException('Consulta remunerada exige valor');
      const at = await tx.attendance.create({ data: { ...d, organizationId: a.orgId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'attendance.created', entityType: 'attendance', entityId: at.id, changes: { scheduledAt: at.scheduledAt, paid: at.paid }, ip: a.ip });
      if (at.leadId) {
        const lead = await tx.lead.findUnique({ where: { id: at.leadId } });
        if (lead && ['novo', 'triagem'].includes(lead.stage)) {
          await tx.lead.update({ where: { id: lead.id }, data: { stage: 'consulta', stageChangedAt: new Date() } });
          await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lead.stage_changed', entityType: 'lead', entityId: lead.id, changes: { de: lead.stage, para: 'consulta', motivo: 'atendimento agendado' }, ip: a.ip });
        }
      }
      return at;
    });
  }

  updateAttendance(a: OrgContext, id: string, d: Prisma.AttendanceUncheckedUpdateInput) {
    return this.db.tenant(a, async (tx) => {
      const before = await tx.attendance.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Atendimento não encontrado');
      if (d.confidentialNotes !== undefined && before.professionalId !== a.userId && a.roleKey !== 'admin') {
        throw new BadRequestException('Só o profissional responsável edita anotações sigilosas');
      }
      const at = await tx.attendance.update({ where: { id }, data: d });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'attendance.updated', entityType: 'attendance', entityId: id, changes: diff(before, d as any), ip: a.ip });
      return this.redact(a, at);
    });
  }

  // ---------- Propostas (05.04) ----------

  /** Cada alteração gera nova versão; versões anteriores ficam preservadas. */
  createProposal(a: OrgContext, d: { leadId?: string; contactId?: string; scope: string; exclusions?: string; amountCents: number; installments: number; validUntil: string }) {
    return this.db.tenant(a, async (tx) => {
      if (!d.leadId && !d.contactId) throw new BadRequestException('Vincule a proposta a um lead ou contato');
      const last = await tx.proposal.findFirst({ where: d.leadId ? { leadId: d.leadId } : { contactId: d.contactId }, orderBy: { version: 'desc' } });
      if (last && ['rascunho', 'enviada'].includes(last.status)) {
        await tx.proposal.update({ where: { id: last.id }, data: { status: 'substituida' } });
      }
      const p = await tx.proposal.create({
        data: { ...d, validUntil: new Date(d.validUntil), organizationId: a.orgId, version: (last?.version ?? 0) + 1, createdById: a.userId },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'proposal.created', entityType: 'proposal', entityId: p.id, changes: { version: p.version, amountCents: p.amountCents }, ip: a.ip });
      if (d.leadId) {
        const lead = await tx.lead.findUnique({ where: { id: d.leadId } });
        if (lead && ['novo', 'triagem', 'consulta'].includes(lead.stage)) {
          await tx.lead.update({ where: { id: lead.id }, data: { stage: 'proposta', stageChangedAt: new Date() } });
          await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lead.stage_changed', entityType: 'lead', entityId: lead.id, changes: { de: lead.stage, para: 'proposta', motivo: 'proposta criada' }, ip: a.ip });
        }
      }
      return p;
    });
  }

  setProposalStatus(a: OrgContext, id: string, status: 'enviada' | 'aceita' | 'recusada') {
    return this.db.tenant(a, async (tx) => {
      const p = await tx.proposal.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Proposta não encontrada');
      const allowed: Record<string, string[]> = { rascunho: ['enviada'], enviada: ['aceita', 'recusada'] };
      if (!allowed[p.status]?.includes(status)) throw new BadRequestException(`Proposta ${p.status} não pode passar para ${status}`);
      if (status === 'aceita' && p.validUntil < new Date(new Date().toDateString())) throw new BadRequestException('Proposta vencida: gere nova versão');
      const u = await tx.proposal.update({ where: { id }, data: { status } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'proposal.status', entityType: 'proposal', entityId: id, changes: { de: p.status, para: status }, ip: a.ip });
      return { ...u, note: status === 'aceita' ? 'Aceite registrado. O contrato de honorários continua necessário conforme o fluxo interno.' : undefined };
    });
  }

  // ---------- Relatório de origem e conversão (05.02, 05.07) ----------

  funnelReport(a: OrgContext, from: Date, to: Date) {
    return this.db.tenant(a, async (tx) => {
      // Coorte: leads criados no período; conversão = contratados / (contratados + perdidos + em aberto)
      const leads = await tx.lead.findMany({ where: { createdAt: { gte: from, lte: to } }, select: { source: true, stage: true } });
      const bySource = new Map<string, { total: number; contratado: number; perdido: number; aberto: number }>();
      for (const l of leads) {
        const s = bySource.get(l.source) ?? { total: 0, contratado: 0, perdido: 0, aberto: 0 };
        s.total++;
        if (l.stage === 'contratado') s.contratado++;
        else if (l.stage === 'perdido') s.perdido++;
        else s.aberto++;
        bySource.set(l.source, s);
      }
      const total = leads.length;
      const won = leads.filter((l) => l.stage === 'contratado').length;
      return {
        period: { from, to },
        total,
        byStage: Object.fromEntries(STAGES.map((s) => [s, leads.filter((l) => l.stage === s).length])),
        conversionRate: total ? won / total : null,
        bySource: [...bySource.entries()].map(([source, v]) => ({ source, ...v, conversionRate: v.total ? v.contratado / v.total : null })),
        note: 'Coorte por data de criação do lead. Leads em aberto ainda podem converter; a taxa do período é parcial até todos serem concluídos.',
      };
    });
  }
}
