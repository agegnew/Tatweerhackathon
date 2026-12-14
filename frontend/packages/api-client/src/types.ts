// Types derived from the generated contract. Nothing here exists at runtime.
import type { operations as Ops } from './generated/schema';
import type { IdempotentOperationId, IfMatchRequiredOperationId, OperationId } from './generated/operations';

export type { IdempotentOperationId, IfMatchRequiredOperationId, OperationId };

type Json<T> = T extends { content: { 'application/json': infer B } } ? B : never;
type SuccessKeys<R> = Extract<keyof R, 200 | 201 | 202 | 204>;

/** Success body of an operation: `{ data }` or `{ data, page: { nextCursor } }`. */
export type OpResponse<K extends OperationId> = Ops[K] extends { responses: infer R } ? Json<R[SuccessKeys<R>]> : never;
/** The `data` member of the success body. */
export type OpData<K extends OperationId> = OpResponse<K> extends { data: infer D } ? D : never;
/** One item of a list operation's `data`. */
export type OpItem<K extends OperationId> = OpData<K> extends ReadonlyArray<infer I> ? I : never;
/** JSON request body of an operation. */
export type OpBody<K extends OperationId> = Ops[K] extends { requestBody?: infer B } ? Json<NonNullable<B>> : never;
type Params<K extends OperationId> = Ops[K] extends { parameters: infer P } ? P : never;
export type OpPath<K extends OperationId> = Params<K> extends { path: infer X } ? X : never;
export type OpQuery<K extends OperationId> = Params<K> extends { query?: infer X } ? X : never;

type Has<T> = [T] extends [never] ? false : [T] extends [undefined] ? false : true;

/** Options every request accepts. */
export interface RequestOptions {
  /** Cancels the request; a cancelled call rejects with the AbortError (never shown to the user). */
  signal?: AbortSignal;
  /** Client timeout in ms (default 30 s). A timeout rejects with ApiError(0, 'TIMEOUT'). */
  timeoutMs?: number;
  /** Skip the global onUnauthenticated / onForbidden hooks for this call (e.g. `GET /me` on a sign-in page). */
  quiet?: boolean;
}

/** Options for a path-based call (`api.get('/me')`). */
export interface CallOptions extends RequestOptions {
  /** Query string values; `undefined`/`null` are skipped, arrays repeat the key. */
  query?: Record<string, string | number | boolean | null | undefined | ReadonlyArray<string | number>>;
  /**
   * One key per user intent: reuse it when retrying the same intent so the server replays instead of repeating;
   * make a new one (newIdempotencyKey()) when the intent changes (new quote, new version).
   */
  idempotencyKey?: string;
  /** Resource version from the body (`version`); sent as `If-Match: "<n>"`. */
  ifMatch?: number;
  /** Extra request headers (rarely needed). */
  headers?: Record<string, string>;
}

/** Arguments for api.call(): only the parts this operation has; Idempotency-Key and If-Match are required where the contract requires them. */
export type CallArgs<K extends OperationId> = (Has<OpPath<K>> extends true ? { path: OpPath<K> } : { path?: never }) &
  (Has<OpQuery<K>> extends true ? { query?: OpQuery<K> } : { query?: never }) &
  (Has<OpBody<K>> extends true ? { body: OpBody<K> } : { body?: never }) &
  (K extends IdempotentOperationId ? { idempotencyKey: string } : { idempotencyKey?: string }) &
  (K extends IfMatchRequiredOperationId ? { ifMatch: number } : { ifMatch?: number }) &
  RequestOptions;

/** When every member of CallArgs<K> is optional, the args object may be omitted. */
export type CallArgsParam<K extends OperationId> = Record<never, never> extends CallArgs<K> ? [args?: CallArgs<K>] : [args: CallArgs<K>];

/** Shape of list responses. */
export interface Page<T> {
  data: T[];
  page?: { nextCursor: string | null };
}

/** Shape of single-resource responses. */
export interface One<T> {
  data: T;
}
