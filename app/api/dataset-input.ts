export * from "@/app/lib/dataset-input";
import { url } from "@/app/lib/dataset-input";
import { ApiError } from "@/app/lib/api/errors";
export async function avatarForm(request: Request) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const source = url.safeParse(form?.get("source_url"));
  if (!(file instanceof File) || !source.success)
    throw new ApiError(
      400,
      "validation_failed",
      "Expected an image file and optional source URL.",
    );
  return [file, form?.has("source_url") ? source.data : undefined] as const;
}

import { z } from "zod";
import {
  actor,
  persona,
  nullableText,
  watch,
  linkEdit as linkFields,
  message,
} from "@/app/lib/dataset-input";
import { validDates, dateIssue } from "@/app/lib/dataset-input";
export const personaEdit = persona.partial().extend({ expected: persona.omit({avatar_url: true}).partial().extend({handle: z.string().optional(), platform: z.string().optional(), notes: z.string().nullish(), profile_url: z.string().nullish(), avatar_source_url: z.string().nullish()}).optional() }).refine(validDates, dateIssue);
export const linkPatch = linkFields.partial().extend({expected: linkFields.partial().extend({rationale: z.string().optional(), evidence_url: z.string().nullish()}).optional()});
export const actorEdit = actor
  .partial()
  .extend({ expected_updated_at: z.iso.datetime({ offset: true }).optional() });
export const watchEdit = watch.extend({
  only_if_exists: z.boolean().optional(),
});
export const messageEdit = message
  .partial()
  .extend({ expected: message.partial().extend({excerpt: z.string().nullish(), url: z.string().nullish(), metadata: z.record(z.string(), z.json()).optional()}).optional() })
  .refine(
    (v) => Object.keys(v).some(k => k !== "expected") && Object.keys(v.expected ?? {}).every(k => k in v && k !== "expected"),
    "Provide at least one message field.",
  );
export const keyEdit = z.strictObject({ armored_key: nullableText, expected_armored_key: z.string().nullish() });
