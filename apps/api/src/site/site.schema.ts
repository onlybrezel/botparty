import type { SiteSettings } from '@botparty/shared';
import { z } from 'zod';
import { normalizeProfanityText } from '../moderation/chat-text';

export const siteSettingsSchema: z.ZodType<SiteSettings> = z.object({
  registrationOpen: z.boolean(),
  guestChat: z.boolean(),
  blockedWords: z
    .array(
      z
        .string()
        .trim()
        .min(2, 'A blocked word needs at least 2 characters.')
        .max(40, 'A blocked word can have at most 40 characters.')
        .refine((word) => normalizeProfanityText(word).length > 0, 'A blocked word needs letters or numbers.'),
    )
    .max(200, 'At most 200 blocked words.')
    .transform((words) => [...new Map(words.map((word) => [word.toLowerCase(), word])).values()]),
  notice: z
    .object({
      text: z
        .string()
        .trim()
        .min(1, 'Enter a text for the notice.')
        .max(200, 'The notice can have at most 200 characters.'),
      until: z.iso
        .datetime({ offset: true, error: 'Enter a valid end for the notice.' })
        .transform((value) => new Date(value).toISOString())
        .nullable(),
    })
    .strict()
    .nullable(),
}).strict();
