import { z } from 'zod';

export const AuthorSchema = z.object({
  email: z.string().email(),
  firstName: z.string(),
  lastName: z.string(),
  organization: z.string(),
  countryCode: z.string(),
});

export type Author = z.infer<typeof AuthorSchema>;

export const SupportingDocMetaSchema = z.object({
  slot: z.union([z.literal(1), z.literal(2)]),
  fileName: z.string(),
  mimeType: z.string().default('application/octet-stream'),
  size: z.number().default(0),
});

export type SupportingDocMeta = z.infer<typeof SupportingDocMetaSchema>;

export const PaperSchema = z.object({
  id: z.string(),
  title: z.string(),
  abstract: z.string(),
  keywords: z.array(z.string()).default([]),
  fullText: z.string().default(''),
  authors: z.array(AuthorSchema).default([]),
  primaryContactId: z.string().default(''),
  paperFileName: z.string().optional(),
  supportingDocs: z.array(SupportingDocMetaSchema).max(2).optional(),
  createdAt: z.number().default(() => Date.now()),
});

export type Paper = z.infer<typeof PaperSchema>;

export const ExtensionSettingsSchema = z.object({
  // [D4] backendBaseUrl removed — no server needed.
  // Old stored values with this field are silently stripped by Zod on parse.
  autoUploadPdf: z.boolean().default(true),
  modelName: z.string().default('nvidia/nemotron-3.5-lightning-30b-a3b'),
  rememberApiKey: z.boolean().default(true),
});

export type ExtensionSettings = z.infer<typeof ExtensionSettingsSchema>;
