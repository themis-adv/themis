import { Tx } from '../common/db.service';

/** Ao originar prazo/tarefa/compromisso, a publicação passa a "em tratamento" (09.05/09.07). */
export async function touchPublication(tx: Tx, publicationId: string | null | undefined) {
  if (!publicationId) return;
  await tx.publication.updateMany({ where: { id: publicationId, status: { in: ['recebida', 'em_analise'] } }, data: { status: 'em_tratamento', readAt: new Date() } });
}
