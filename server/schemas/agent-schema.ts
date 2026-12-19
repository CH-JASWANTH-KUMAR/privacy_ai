import { z } from 'zod';
import { isValidNavigationUrl } from '../../lib/privacy/privacy-guard.ts';

/**
 * Strict Zod schemas for the AgentKavach AI backend (`POST /api/agent`).
 *
 * All observation schemas use `.strict()` so unexpected raw-observation keys
 * (such as `visibleText`, `value`, `valueExcluded`, `stats`, `screenshot`,
 * or `sanitizedScreenshot`) are immediately rejected.
 */

export const BoundingBoxSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite(),
    height: z.number().finite(),
  })
  .strict();

export const PageHeadingSchema = z
  .object({
    level: z.number().int().min(1).max(6),
    text: z.string(),
  })
  .strict();

export const SanitizedInteractiveElementSchema = z
  .object({
    id: z.string().min(1),
    tag: z.string().min(1),
    type: z.string().optional(),
    role: z.string().optional(),
    label: z.string().optional(),
    accessibleName: z.string().optional(),
    text: z.string().optional(),
    placeholder: z.string().optional(),
    autocomplete: z.string().optional(),
    sanitizedValue: z.string().optional(),
    redacted: z.boolean().optional(),
    isSensitiveField: z.boolean(),
    disabled: z.boolean(),
    href: z.string().optional(),
    boundingBox: BoundingBoxSchema,
  })
  .strict();

export const SanitizedObservationSchema = z
  .object({
    observationId: z.string().min(1),
    documentId: z.string().min(1),
    tabId: z.number().int().nonnegative().optional(),
    title: z.string(),
    url: z.string(),
    sanitizedText: z.string(),
    headings: z.array(PageHeadingSchema),
    elements: z.array(SanitizedInteractiveElementSchema),
    capturedAt: z.string().min(1),
    verifiedAt: z.string().min(1),
    truncated: z.boolean(),
    truncationReasons: z.array(z.string()),
    // Explicitly forbid any screenshot payload until visual redaction is implemented.
    sanitizedScreenshot: z.undefined().optional(),
  })
  .strict();

export const AgentRequestSchema = z
  .object({
    task: z.string().trim().min(1, 'Task must not be empty.').max(2_000, 'Task is too long.'),
    observation: SanitizedObservationSchema,
  })
  .strict();

export const AgentActionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('click'),
      elementId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal('scroll'),
      direction: z.enum(['up', 'down']),
    })
    .strict(),
  z
    .object({
      type: z.literal('navigate'),
      url: z
        .string()
        .trim()
        .refine((val) => isValidNavigationUrl(val), {
          message:
            'Navigate URL must be http(s), contain no credentials or control characters, and be at most 2048 characters.',
        }),
    })
    .strict(),
]);

export const AgentResponseSchema = z
  .object({
    message: z.string().trim().min(1),
    proposedAction: AgentActionSchema.optional(),
    actionExplanation: z.string().optional(),
    modelLabel: z.string().optional(),
    requestId: z.string().optional(),
  })
  .strict();

export type ValidatedAgentRequest = z.infer<typeof AgentRequestSchema>;
export type ValidatedAgentResponse = z.infer<typeof AgentResponseSchema>;
