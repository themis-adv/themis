import { Injectable } from '@nestjs/common';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';

export interface NotifyInput {
  orgId: string;
  userIds: string[];
  kind: string;
  title: string;
  body?: string;
  link?: string;
  sourceType?: string;
  sourceId?: string;
  /** Evita notificação repetida para o mesmo evento (02.05). */
  dedupKey?: string;
}

@Injectable()
export class NotificationsService {
  constructor(private db: DbService) {}

  async notify(tx: Tx, n: NotifyInput) {
    for (const userId of new Set(n.userIds)) {
      await tx.notification.createMany({
        data: [{ organizationId: n.orgId, userId, kind: n.kind, title: n.title, body: n.body, link: n.link, sourceType: n.sourceType, sourceId: n.sourceId, dedupKey: n.dedupKey }],
        skipDuplicates: true,
      });
    }
  }

  list(a: OrgContext, unreadOnly: boolean) {
    return this.db.tenant(a, async (tx) => {
      const where = { userId: a.userId, ...(unreadOnly ? { readAt: null } : {}) };
      const [rows, unread] = await Promise.all([
        tx.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 }),
        tx.notification.count({ where: { userId: a.userId, readAt: null } }),
      ]);
      return { rows, unread };
    });
  }

  markRead(a: OrgContext, ids: string[] | 'all') {
    return this.db.tenant(a, (tx) =>
      tx.notification.updateMany({ where: { userId: a.userId, readAt: null, ...(ids === 'all' ? {} : { id: { in: ids } }) }, data: { readAt: new Date() } }));
  }
}
