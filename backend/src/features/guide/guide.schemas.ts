import { z } from 'zod';

const zPoint = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const GUIDE_MAX_MESSAGES = 12;
export const GUIDE_MAX_MESSAGE_CHARS = 2000;

/**
 * OpenAPI GuideChatInput. Stateless: the client sends the visible conversation (text only) each time; the server
 * stores none of it. `start` is used only server-side for distances and routes, never sent to the model.
 */
export const GuideChatInput = z
  .strictObject({
    regionId: z.uuid(),
    locale: z.enum(['en', 'ar']).optional(),
    start: zPoint.optional(),
    /** Asked by voice: the reply is read aloud, so it should be short and easy to say. */
    voice: z.boolean().optional(),
    messages: z
      .array(
        z.strictObject({
          role: z.enum(['user', 'assistant']),
          text: z.string().trim().min(1).max(GUIDE_MAX_MESSAGE_CHARS),
        }),
      )
      .min(1)
      .max(GUIDE_MAX_MESSAGES),
  })
  .refine((v) => v.messages[0]?.role === 'user' && v.messages[v.messages.length - 1]?.role === 'user', {
    message: 'The conversation must start and end with a user message',
    path: ['messages'],
  })
  .refine((v) => v.messages.every((m, i) => i === 0 || m.role !== v.messages[i - 1].role), {
    message: 'User and assistant messages must alternate',
    path: ['messages'],
  });
export type GuideChatInputDto = z.infer<typeof GuideChatInput>;

/** OpenAPI RouteAssistantInput: a natural-language route request, planned by the deterministic route planner. */
export const RouteAssistantInput = z.strictObject({
  regionId: z.uuid(),
  start: zPoint,
  /** Earliest departure; omitted = now. */
  startsAt: z.iso.datetime({ offset: true }).optional(),
  prompt: z.string().trim().min(1).max(1000),
  locale: z.enum(['en', 'ar']).optional(),
  travelMode: z.enum(['DRIVING', 'WALKING']).optional(),
});
export type RouteAssistantInputDto = z.infer<typeof RouteAssistantInput>;
