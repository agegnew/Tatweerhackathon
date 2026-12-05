/** Event envelope (12-API-SPECIFICATION §8). Payloads are minimal: ids, versions, amounts — no secrets/addresses. */
export interface DomainEvent<P = Record<string, unknown>> {
  eventId: string;
  type: string;
  occurredAt: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  schemaVersion: 1;
  payload: P;
}

export interface PublishInput<P = Record<string, unknown>> {
  type: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion?: number;
  payload: P;
}

export interface EventConsumer {
  /** Stable unique consumer name used for inbox deduplication, e.g. 'passport.award-purchase-stamp'. */
  name: string;
  eventTypes: string[];
  /** Runs inside a transaction together with the consumer-inbox insert. Must be idempotent by domain keys too. */
  handle(event: DomainEvent): Promise<void>;
}
