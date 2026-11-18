import { z } from "zod";

import { CONTENT_SOURCES, CONTENT_TYPES } from "./content-service";

const imageBlock = z.object({
  type: z.literal("image"),
  assetId: z.string().uuid().optional(),
  url: z.string().url().max(2000).optional(),
});

export const contentBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().min(1).max(20000) }),
  z.object({ type: z.literal("formula"), latex: z.string().min(1).max(2000) }),
  imageBlock,
  z.object({
    type: z.literal("interactive"),
    classroomId: z.string().trim().min(1).max(200),
    url: z.string().url().max(2000).optional().nullable(),
    warning: z.string().trim().max(1000).optional().nullable(),
    requiredInteractionIds: z
      .array(z.string().trim().min(1).max(100))
      .max(50)
      .optional(),
  }),
]);

export const createContentSchema = z.object({
  title: z.string().trim().min(1).max(120),
  type: z.enum(CONTENT_TYPES),
  description: z.string().trim().max(2000).optional(),
  visibility: z.enum(["private", "org"]).default("private"),
  source: z.enum(CONTENT_SOURCES).default("teacher"),
  license: z.string().trim().max(200).optional(),
  blocks: z.array(contentBlockSchema).min(1).max(50),
});

export const createVersionSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  blocks: z.array(contentBlockSchema).min(1).max(50),
});

export const reviewContentSchema = z.object({
  decision: z.enum(["approved", "rejected", "changes_requested"]),
  comment: z.string().trim().max(1000).optional(),
});
