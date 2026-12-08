import type { ContractsService } from '../contracts/contracts.service';
import type { BillingService } from '../finance/billing.service';

/** Encaminha um evento de provedor ao módulo dono. Sempre reconsulta a API do provedor antes de agir. */
export function dispatchEvent(contracts: ContractsService, billing: BillingService, ev: { id: string; organizationId: string; provider: string; type: string; externalId: string | null }) {
  if (ev.provider === 'zapsign') return ev.externalId ? contracts.syncByToken(ev.organizationId, ev.externalId) : Promise.resolve({ ignored: true });
  if (ev.provider === 'asaas') return billing.applyAsaasEvent(ev.organizationId, ev.type, ev.externalId, ev.id);
  return Promise.resolve({ ignored: true });
}
