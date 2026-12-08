import type { Tx } from './db.service';

/**
 * Eventos de domínio (20.03). Gravados na MESMA transação da mudança (padrão outbox): se a mudança
 * não for confirmada, o evento também não existe. O processamento é assíncrono (EventsWorker).
 * Os dados do evento são mínimos e nunca levam texto sigiloso — consumidores consultam a API.
 */
export const EVENT_TYPES = {
  'publicacao.recebida': 'Publicação recebida',
  'prazo.criado': 'Prazo criado',
  'prazo.validado': 'Prazo validado',
  'tarefa.criada': 'Tarefa criada',
  'contrato.assinado': 'Contrato assinado',
  'contrato.recusado': 'Assinatura recusada ou expirada',
  'pagamento.recebido': 'Pagamento recebido',
  'pagamento.estornado': 'Pagamento estornado',
  'portal.mensagem_recebida': 'Mensagem do cliente pelo portal',
  'portal.documento_enviado': 'Documento enviado pelo cliente',
  'processo.andamento': 'Novo andamento capturado',
  'integracao.falha': 'Falha de integração',
} as const;
export type EventType = keyof typeof EVENT_TYPES;

export async function emit(tx: Tx, orgId: string, type: EventType, entity: { type?: string; id?: string } = {}, data: Record<string, unknown> = {}) {
  await tx.domainEvent.create({ data: { organizationId: orgId, type, entityType: entity.type ?? null, entityId: entity.id ?? null, data: data as never } });
}
