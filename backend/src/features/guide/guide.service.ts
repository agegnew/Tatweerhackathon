import type Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { AppConfig, Env } from '../../core/config/app-config';
import { DomainError, Errors } from '../../core/http/errors';
import { GeoPoint } from '../../core/maps/geo';
import { Actor, actorScope } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { RoutePreviewDto, RoutesService } from '../routes/routes.service';
import { GuideCatalog, GuideRegion } from './guide-catalog.service';
import { GuideLlm } from './guide-llm';
import {
  CHAT_ANSWER_SCHEMA,
  ChatAnswer,
  contextMessage,
  GUIDE_SYSTEM_PROMPT,
  ROUTE_ANSWER_SCHEMA,
  RouteAnswer,
} from './guide-prompt';
import { GUIDE_TOOLS, GuideToolbox, UnderstoodRoute } from './guide-tools';
import { GuideChatInputDto, RouteAssistantInputDto } from './guide.schemas';

/** Model requests per visitor request: tool rounds plus the final answer. */
export const MAX_MODEL_CALLS = 5;
/** Tool calls executed from one model turn (extra calls get an error result asking to narrow down). */
export const MAX_TOOLS_PER_TURN = 5;
/** Wall-clock budget of one guide request, all model calls and tools included. */
export const REQUEST_DEADLINE_MS = 75_000;
/** When less than this is left, the next call is the last: the model must answer without tools. */
export const FINAL_CALL_RESERVE_MS = 25_000;
/** Guide requests running at once in one API process; more get 503 (each holds a slot for up to the deadline). */
export const MAX_IN_FLIGHT = 16;
export interface RateWindow {
  limit: number;
  windowSeconds: number;
}
/**
 * Abuse and cost controls (not business rules): requests per session and per IP, per minute and per hour.
 * Defaults 8/min and 60/h per session, 30/min and 300/h per IP; each is configurable (RATE_LIMIT_AI_GUIDE_*), so a
 * venue where everyone shares one NAT address can raise the IP limits.
 */
export function guideLimits(env: Env): { perSession: RateWindow[]; perIp: RateWindow[] } {
  return {
    perSession: [
      { limit: env.RATE_LIMIT_AI_GUIDE_PER_SESSION_MINUTE, windowSeconds: 60 },
      { limit: env.RATE_LIMIT_AI_GUIDE_PER_SESSION_HOUR, windowSeconds: 3600 },
    ],
    perIp: [
      { limit: env.RATE_LIMIT_AI_GUIDE_PER_IP_MINUTE, windowSeconds: 60 },
      { limit: env.RATE_LIMIT_AI_GUIDE_PER_IP_HOUR, windowSeconds: 3600 },
    ],
  };
}
const MAX_REPLY_CHARS = 2000;
const MAX_NOTE_CHARS = 300;
const MAX_PLACE_CARDS = 6;
const MAX_FOLLOW_UPS = 3;

export interface GuidePlaceCardDto {
  businessId: string;
  branchId: string;
  name: { en: string; ar?: string };
  category: string;
  distanceMeters: number;
  distanceFrom: 'VISITOR' | 'AREA_CENTRE';
  openNow: boolean;
  hoursNext24h: string;
  priceFromMinor?: number;
  why: string;
}

export interface GuideReplyDto {
  reply: string;
  places: GuidePlaceCardDto[];
  route: RoutePreviewDto | null;
  followUps: string[];
  aiGenerated: true;
  model: string;
}

export interface RouteAssistantDto {
  route: RoutePreviewDto | null;
  understood: UnderstoodRoute | null;
  summary: string;
  stopNotes: Array<{ branchId: string; note: string }>;
  followUps: string[];
  aiGenerated: true;
  model: string;
}

const clip = (s: string, max: number) => {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
};

/**
 * Liwa Guide (AI). A bounded tool loop over read-only public data: the model can search places, read storefronts,
 * list events and challenges, and call the deterministic route planner (BE-023), which stays the only source of
 * stop order, times and spend. The final answer is schema-constrained JSON whose place and route ids are accepted
 * only if a tool returned them in this request. Nothing from the conversation is stored; the visitor's
 * coordinates never leave the server. Without a provider every endpoint answers 503 AI_GUIDE_UNAVAILABLE and the
 * rest of the product is unaffected (02-FEATURES: the core works without AI).
 */
@Injectable()
export class GuideService {
  private readonly logger = new Logger(GuideService.name);
  private dailyCount = 0;
  private dailyResetAt = 0;
  private inFlight = 0;

  constructor(
    private readonly llm: GuideLlm,
    private readonly catalog: GuideCatalog,
    private readonly routes: RoutesService,
    private readonly limiter: RateLimiter,
    private readonly config: AppConfig,
  ) {}

  chat(actor: Actor, input: GuideChatInputDto, now = new Date()): Promise<GuideReplyDto> {
    return this.withSlot(() => this.runChat(actor, input, now));
  }

  planRoute(actor: Actor, input: RouteAssistantInputDto, now = new Date()): Promise<RouteAssistantDto> {
    return this.withSlot(() => this.runRoute(actor, input, now));
  }

  /** Bounds concurrent guide requests per process (each can hold a worker for up to REQUEST_DEADLINE_MS). */
  private async withSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inFlight >= MAX_IN_FLIGHT) {
      throw Errors.unavailable('AI_GUIDE_UNAVAILABLE', 'The Liwa Guide is busy right now; try again in a moment or use search and the route planner');
    }
    this.inFlight++;
    try {
      return await fn();
    } finally {
      this.inFlight--;
    }
  }

  private async runChat(actor: Actor, input: GuideChatInputDto, now: Date): Promise<GuideReplyDto> {
    const { region, origin, originIsVisitor } = await this.prepare(actor, input.regionId, input.start);
    const toolbox = new GuideToolbox(this.catalog, this.routes, { actor, region, origin, originIsVisitor, startsAt: now, now });
    const messages: Anthropic.Beta.BetaMessageParam[] = input.messages.map((m) => ({ role: m.role, content: m.text }));
    messages.push({
      role: 'system',
      content: contextMessage({ regionName: region.name.en, timezone: region.timezone, now, startsAt: now, originIsVisitor, locale: input.locale ?? null, mode: 'chat', voice: input.voice === true }),
    });
    const voiceModel = input.voice === true && this.config.env.AI_GUIDE_VOICE_MODEL ? this.config.env.AI_GUIDE_VOICE_MODEL : undefined;
    const { json, model } = await this.loop('chat', messages, toolbox, CHAT_ANSWER_SCHEMA, voiceModel);
    const answer = this.parse(ChatAnswer, json);

    const places: GuidePlaceCardDto[] = [];
    for (const p of answer.places) {
      const seen = toolbox.seenPlaces.get(p.businessId);
      if (!seen || places.some((x) => x.businessId === seen.businessId)) continue;
      places.push({
        businessId: seen.businessId,
        branchId: seen.branchId,
        name: seen.name.ar ? { en: seen.name.en, ar: seen.name.ar } : { en: seen.name.en },
        category: seen.category,
        distanceMeters: seen.distanceMeters,
        distanceFrom: originIsVisitor ? 'VISITOR' : 'AREA_CENTRE',
        openNow: seen.openNow,
        hoursNext24h: seen.hoursNext24h,
        ...(seen.priceFromMinor !== null ? { priceFromMinor: seen.priceFromMinor } : {}),
        why: clip(p.why, MAX_NOTE_CHARS),
      });
      if (places.length >= MAX_PLACE_CARDS) break;
    }
    const planned = answer.routePreviewId ? toolbox.routes.get(answer.routePreviewId) : undefined;
    const route = planned && planned.preview.stops.length ? planned.preview : null;
    return {
      reply: clip(answer.reply, MAX_REPLY_CHARS),
      places,
      route,
      followUps: answer.followUps.map((f) => clip(f, MAX_NOTE_CHARS)).filter(Boolean).slice(0, MAX_FOLLOW_UPS),
      aiGenerated: true,
      model,
    };
  }

  private async runRoute(actor: Actor, input: RouteAssistantInputDto, now: Date): Promise<RouteAssistantDto> {
    const startsAt = input.startsAt ? new Date(input.startsAt) : now;
    const { region, origin, originIsVisitor } = await this.prepare(actor, input.regionId, input.start);
    const toolbox = new GuideToolbox(this.catalog, this.routes, { actor, region, origin, originIsVisitor, startsAt, now });
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      { role: 'user', content: input.prompt },
      {
        role: 'system',
        content: contextMessage({
          regionName: region.name.en,
          timezone: region.timezone,
          now,
          startsAt,
          originIsVisitor,
          locale: input.locale ?? null,
          mode: 'route',
          travelMode: input.travelMode,
        }),
      },
    ];
    const { json, model } = await this.loop('route', messages, toolbox, ROUTE_ANSWER_SCHEMA);
    const answer = this.parse(RouteAnswer, json);
    // An explicit null means "nothing fits" (the summary says so); only an id the server never issued falls back to
    // the last planned route. A route without stops is never presented.
    const picked = answer.routePreviewId === null ? null : (toolbox.routes.get(answer.routePreviewId) ?? toolbox.lastRoute);
    const chosen = picked && picked.preview.stops.length ? picked : null;
    const branchIds = new Set(chosen?.preview.stops.map((s) => s.branchId) ?? []);
    return {
      route: chosen?.preview ?? null,
      // With no route, the last preferences tried still prefill the manual route form.
      understood: chosen?.understood ?? toolbox.lastRoute?.understood ?? null,
      summary: clip(answer.summary, MAX_REPLY_CHARS),
      stopNotes: answer.stopNotes
        .filter((n, i, all) => branchIds.has(n.branchId) && all.findIndex((x) => x.branchId === n.branchId) === i)
        .map((n) => ({ branchId: n.branchId, note: clip(n.note, MAX_NOTE_CHARS) })),
      followUps: answer.followUps.map((f) => clip(f, MAX_NOTE_CHARS)).filter(Boolean).slice(0, MAX_FOLLOW_UPS),
      aiGenerated: true,
      model,
    };
  }

  /** Session, kill switch, rate limits, region and reference point. Limits are counted before any provider call. */
  private async prepare(actor: Actor, regionId: string, start: GeoPoint | undefined): Promise<{ region: GuideRegion; origin: GeoPoint; originIsVisitor: boolean }> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    if (this.llm.name === 'disabled' || !this.config.env.EXTERNAL_EFFECTS_ENABLED) {
      throw Errors.unavailable('AI_GUIDE_UNAVAILABLE', 'The Liwa Guide is not available right now; use search and the route planner');
    }
    const limits = guideLimits(this.config.env);
    for (const w of limits.perSession) this.limiter.consume(`ai-guide:session:${w.windowSeconds}`, scope, w.limit, w.windowSeconds);
    if (actor.ip) for (const w of limits.perIp) this.limiter.consume(`ai-guide:ip:${w.windowSeconds}`, actor.ip, w.limit, w.windowSeconds);
    this.consumeDailyBudget();
    const region = await this.catalog.region(regionId);
    if (!region) throw Errors.notFound('Region not found');
    if (start) return { region, origin: start, originIsVisitor: true };
    const centre = await this.catalog.regionCentre(region.id);
    if (!centre) throw Errors.unprocessable('GUIDE_NO_PLACES', 'There are no visible places in this region yet');
    return { region, origin: centre, originIsVisitor: false };
  }

  /**
   * Whether a guide request could be served right now (feature flag for clients, A10): provider configured, external
   * effects on and daily budget left. Rate limits are per caller and not reflected. Consumes nothing.
   */
  isAvailable(): boolean {
    if (this.llm.name === 'disabled' || !this.config.env.EXTERNAL_EFFECTS_ENABLED) return false;
    const used = Date.now() >= this.dailyResetAt ? 0 : this.dailyCount;
    return used < this.config.env.AI_GUIDE_DAILY_LIMIT;
  }

  /** Process-wide daily cap on guide requests (cost control; 0 disables the guide). */
  private consumeDailyBudget() {
    const now = Date.now();
    if (now >= this.dailyResetAt) {
      this.dailyCount = 0;
      this.dailyResetAt = now + 86_400_000;
    }
    if (this.dailyCount >= this.config.env.AI_GUIDE_DAILY_LIMIT) {
      throw Errors.unavailable('AI_GUIDE_UNAVAILABLE', 'The Liwa Guide has reached its daily limit; use search and the route planner');
    }
    this.dailyCount++;
  }

  /**
   * The bounded tool loop. Model turns are appended unchanged (thinking blocks included); tool results go back in
   * one user message per turn. The last allowed call carries an operator note to answer without more tools.
   */
  private async loop(
    mode: 'chat' | 'route',
    messages: Anthropic.Beta.BetaMessageParam[],
    toolbox: GuideToolbox,
    answerSchema: Record<string, unknown>,
    model?: string,
  ): Promise<{ json: unknown; model: string }> {
    const started = Date.now();
    const deadlineAt = started + REQUEST_DEADLINE_MS;
    let tokensIn = 0;
    let tokensOut = 0;
    let cacheRead = 0;
    for (let call = 1; call <= MAX_MODEL_CALLS; call++) {
      const final = call === MAX_MODEL_CALLS || deadlineAt - Date.now() < FINAL_CALL_RESERVE_MS;
      if (final && call > 1) {
        messages.push({ role: 'system', content: 'Tool budget reached: answer now with the information you have, without calling more tools.' });
      }
      const turn = await this.llm.complete({
        system: GUIDE_SYSTEM_PROMPT,
        tools: GUIDE_TOOLS,
        messages,
        answerSchema,
        toolChoice: final ? 'none' : 'auto',
        deadlineAt,
        ...(model ? { model } : {}),
      });
      tokensIn += turn.usage.inputTokens;
      tokensOut += turn.usage.outputTokens;
      cacheRead += turn.usage.cacheReadTokens;
      const done = (outcome: string) =>
        this.logger.log(
          `guide ${mode} ${outcome}: calls=${call} tools=${toolbox.calls} input=${tokensIn} cached=${cacheRead} output=${tokensOut} ` +
            `ms=${Date.now() - started} model=${turn.model}`,
        );
      if (turn.stopReason === 'refusal') {
        done('declined');
        throw Errors.unprocessable('AI_GUIDE_DECLINED', 'The guide cannot help with that request; ask about places, products, events or routes in Liwa');
      }
      if (turn.stopReason === 'tool_use') {
        if (final) break;
        messages.push({ role: 'assistant', content: turn.content });
        const uses = turn.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const [i, use] of uses.entries()) {
          const out =
            i < MAX_TOOLS_PER_TURN
              ? await toolbox.run(use.name, use.input)
              : { text: `Skipped: at most ${MAX_TOOLS_PER_TURN} tool calls per turn.`, isError: true };
          results.push({ type: 'tool_result', tool_use_id: use.id, content: out.text, ...(out.isError ? { is_error: true } : {}) });
        }
        messages.push({ role: 'user', content: results });
        continue;
      }
      if (turn.stopReason === 'end_turn') {
        const text = turn.content
          .map((b) => (b.type === 'text' ? b.text : ''))
          .join('')
          .trim();
        try {
          const json = JSON.parse(text) as unknown;
          done('answered');
          return { json, model: turn.model };
        } catch {
          done('unparseable');
          throw this.unavailable();
        }
      }
      done(`stopped:${turn.stopReason ?? 'none'}`);
      throw this.unavailable();
    }
    this.logger.warn(`guide ${mode} asked for tools on its final call (tools=${toolbox.calls}, ms=${Date.now() - started})`);
    throw this.unavailable();
  }

  private parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, json: unknown): T {
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      this.logger.warn('guide answer did not match its schema');
      throw this.unavailable();
    }
    return parsed.data;
  }

  private unavailable(): DomainError {
    return Errors.unavailable('AI_GUIDE_UNAVAILABLE', 'The guide could not finish this answer; try again or use search and the route planner');
  }
}
