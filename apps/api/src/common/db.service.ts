import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

export interface TenantCtx {
  orgId: string;
  userId: string;
}

/**
 * Acesso ao banco. A aplicação conecta com um papel sujeito a RLS:
 * - tenant(ctx, fn): transação com app.org_id/app.user_id definidos — uso normal.
 * - user(userId, fn): sem escritório ativo; vê só as próprias associações.
 * - system(fn): fluxos de autenticação controlados (login, aceite de convite). Evitar fora de auth.
 * - raw: tabelas globais (User, Session, UserToken), que não têm tenant.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly raw = new PrismaClient();

  async onModuleDestroy() {
    await this.raw.$disconnect();
  }

  tenant<T>(ctx: TenantCtx, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.raw.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.org_id', ${ctx.orgId}, true), set_config('app.user_id', ${ctx.userId}, true)`;
      return fn(tx);
    }, { timeout: 20000 });
  }

  user<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.raw.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
      return fn(tx);
    });
  }

  system<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.raw.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.system', 'on', true)`;
      return fn(tx);
    }, { timeout: 20000 });
  }
}
