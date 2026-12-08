import { NotFoundException } from '@nestjs/common';
import { OrgContext } from '../common/auth-context';
import { formatCNJ } from '../common/br-docs';
import { Tx } from '../common/db.service';
import { assertLinks, assertMembers } from '../common/scope';
import { dateLong, dateShort, fmtAddress, fmtCpfCnpj, money, VarContext } from './render';

export interface ContextRefs {
  contactId?: string | null;
  caseId?: string | null;
  processId?: string | null;
  lawyerId?: string | null;
  contractId?: string | null;
  values?: Record<string, string>;
}

const MODALITY: Record<string, string> = { fixo: 'valor fixo', parcelado: 'valor parcelado', exito: 'êxito', hora: 'por hora', misto: 'misto' };

/**
 * Monta os valores das variáveis a partir dos registros do escritório (respeitando a visibilidade
 * do usuário). Valores informados manualmente (values) completam ou substituem os automáticos.
 */
export async function buildContext(tx: Tx, a: OrgContext, r: ContextRefs): Promise<VarContext> {
  await assertLinks(tx, a, { processId: r.processId, caseId: r.caseId });
  const ctx: VarContext = {};
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  ctx['data.hoje'] = dateLong(today);
  ctx['data.hoje_curta'] = dateShort(today);

  const org = await tx.organization.findFirst({ where: { id: a.orgId } });
  if (org) {
    ctx['escritorio.nome'] = org.name;
    ctx['escritorio.razao_social'] = org.legalName ?? org.name;
    ctx['escritorio.cnpj'] = fmtCpfCnpj(org.cnpj);
    ctx['escritorio.oab'] = org.oabSociety;
    ctx['escritorio.endereco'] = fmtAddress(org.address);
  }
  if (r.contactId) {
    const c = await tx.contact.findFirst({ where: { id: r.contactId, mergedIntoId: null } });
    if (!c) throw new NotFoundException('Contato não encontrado');
    ctx['cliente.nome'] = c.name;
    ctx['cliente.documento'] = fmtCpfCnpj(c.document);
    ctx['cliente.tipo'] = c.kind === 'PF' ? 'pessoa física' : 'pessoa jurídica';
    ctx['cliente.email'] = c.email;
    ctx['cliente.telefone'] = c.phone;
    ctx['cliente.endereco'] = fmtAddress(c.address);
    ctx['cliente.representante'] = c.representative;
  }
  if (r.processId) {
    const p = await tx.legalProcess.findFirst({ where: { id: r.processId } });
    if (p) {
      ctx['processo.numero'] = p.cnj ? formatCNJ(p.cnj) : p.nonCnjNumber;
      ctx['processo.tribunal'] = p.court;
      ctx['processo.orgao'] = p.organ;
      ctx['processo.classe'] = p.className;
      ctx['processo.assunto'] = p.subject;
    }
  }
  if (r.caseId) {
    const c = await tx.case.findFirst({ where: { id: r.caseId } });
    if (c) {
      ctx['caso.titulo'] = c.title;
      ctx['caso.numero'] = String(c.number);
      ctx['caso.area'] = c.area;
    }
  }
  const lawyerId = r.lawyerId ?? a.userId;
  await assertMembers(tx, [lawyerId]);
  const user = await tx.membership.findFirst({ where: { userId: lawyerId, status: 'ACTIVE' }, select: { user: { select: { name: true, email: true } } } });
  if (user) {
    ctx['advogado.nome'] = user.user.name;
    ctx['advogado.email'] = user.user.email;
  }
  const oab = await tx.monitoredOab.findFirst({ where: { lawyerUserId: lawyerId }, orderBy: { createdAt: 'asc' } });
  if (oab) ctx['advogado.oab'] = `OAB/${oab.uf} ${oab.number}`;

  if (r.contractId) {
    const k = await tx.contract.findFirst({ where: { id: r.contractId } });
    if (k) {
      ctx['contrato.numero'] = String(k.number);
      ctx['contrato.objeto'] = k.scope;
      ctx['contrato.vigencia_inicio'] = k.effectiveFrom ? dateShort(k.effectiveFrom.toISOString()) : null;
      ctx['contrato.vigencia_fim'] = k.effectiveTo ? dateShort(k.effectiveTo.toISOString()) : null;
      if (k.parentId) {
        const parent = await tx.contract.findFirst({ where: { id: k.parentId }, select: { number: true } });
        ctx['contrato.original_numero'] = parent ? String(parent.number) : null;
      }
      Object.assign(ctx, feeVars(k.fees as FeeTerms | null));
    }
  }
  for (const [k, v] of Object.entries(r.values ?? {})) if (v != null && String(v).trim()) ctx[k] = String(v);
  return ctx;
}

export interface FeeTerms {
  modality: 'fixo' | 'parcelado' | 'exito' | 'hora' | 'misto';
  total?: string | null;
  installments?: number | null;
  firstDueDate?: string | null;
  successPercent?: string | null;
  successTrigger?: string | null;
  hourlyRate?: string | null;
}

export function feeVars(f: FeeTerms | null): VarContext {
  if (!f) return {};
  const n = f.installments ?? 1;
  return {
    'honorarios.modalidade': MODALITY[f.modality] ?? f.modality,
    'honorarios.valor': f.total ? money(f.total) : null,
    'honorarios.parcelas': f.installments ? String(f.installments) : null,
    'honorarios.valor_parcela': f.total && n ? money((Math.round((Number(f.total) * 100) / n) / 100).toFixed(2)) : null,
    'honorarios.primeiro_vencimento': f.firstDueDate ? dateShort(f.firstDueDate) : null,
    'honorarios.percentual_exito': f.successPercent ? `${String(f.successPercent).replace('.', ',')}%` : null,
    'honorarios.gatilho_exito': f.successTrigger,
    'honorarios.valor_hora': f.hourlyRate ? money(f.hourlyRate) : null,
  };
}
