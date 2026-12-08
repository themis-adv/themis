import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService, Tx } from '../common/db.service';
import { Action, can, Module } from '../common/permissions';
import { linkedScope } from '../common/scope';
import { getFile, putFile, Upload, validateUpload } from './storage';

export const ENTITY_TYPES = ['task', 'deadline', 'publication', 'event', 'fin_entry'] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
const MODULE: Record<EntityType, Module> = { task: 'tarefas', deadline: 'prazos', publication: 'publicacoes', event: 'agenda', fin_entry: 'financeiro' };

@Injectable()
export class AttachmentsService {
  constructor(private db: DbService, private audit: AuditService) {}

  /** O anexo herda o acesso do registro a que pertence (módulo + visibilidade do processo/caso). */
  async assertEntity(tx: Tx, a: OrgContext, type: EntityType, id: string, action: Action) {
    if (!can(a.permissions, MODULE[type], action)) throw new ForbiddenException('Sem permissão');
    const scopeP = await linkedScope(tx, a, { process: true, case: type !== 'publication' });
    const where = { AND: [{ id }, scopeP] };
    const found =
      type === 'task' ? await tx.task.findFirst({ where, select: { id: true } })
      : type === 'deadline' ? await tx.deadline.findFirst({ where, select: { id: true } })
      : type === 'publication' ? await tx.publication.findFirst({ where, select: { id: true } })
      : type === 'fin_entry' ? await tx.finEntry.findFirst({ where, select: { id: true } })
      : await tx.event.findFirst({ where, select: { id: true } });
    if (!found) throw new NotFoundException('Registro não encontrado');
  }

  list(a: OrgContext, type: EntityType, id: string) {
    return this.db.tenant(a, async (tx) => {
      await this.assertEntity(tx, a, type, id, 'view');
      return tx.attachment.findMany({ where: { entityType: type, entityId: id }, orderBy: { createdAt: 'desc' } });
    });
  }

  async upload(a: OrgContext, type: EntityType, id: string, f: Upload | undefined) {
    const meta = validateUpload(f);
    await this.db.tenant(a, (tx) => this.assertEntity(tx, a, type, id, 'edit'));
    const { key, sha256 } = await putFile(a.orgId, f!.buffer);
    return this.db.tenant(a, async (tx) => {
      const row = await tx.attachment.create({
        data: { organizationId: a.orgId, entityType: type, entityId: id, filename: meta.filename, mime: meta.mime, size: f!.size, sha256, storageKey: key, uploadedById: a.userId },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'attachment.upload', entityType: type, entityId: id, changes: { attachmentId: row.id, filename: row.filename, sha256 }, ip: a.ip });
      return row;
    });
  }

  async download(a: OrgContext, attId: string) {
    const row = await this.db.tenant(a, async (tx) => {
      const r = await tx.attachment.findFirst({ where: { id: attId } });
      if (!r) throw new NotFoundException('Anexo não encontrado');
      await this.assertEntity(tx, a, r.entityType as EntityType, r.entityId, 'view');
      return r;
    });
    return { row, data: await getFile(row.storageKey) };
  }
}
