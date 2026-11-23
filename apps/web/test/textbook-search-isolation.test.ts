import { randomUUID } from "node:crypto";

import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  contentChunks,
  db,
  orgs,
  textbookEditions,
  textbookSections,
} from "@k12/db";

import { searchTextbookChunks } from "../lib/textbook-search-service";

const orgA = randomUUID();
const orgB = randomUUID();
const platformEdition = randomUUID();
const privateEditionB = randomUUID();
const platformSection = randomUUID();
const privateSectionB = randomUUID();
const platformChunk = randomUUID();
const privateChunkB = randomUUID();

beforeAll(async () => {
  await db.insert(orgs).values([
    { id: orgA, type: "personal", name: "检索 A" },
    { id: orgB, type: "personal", name: "检索 B" },
  ]);
  await db.insert(textbookEditions).values([
    {
      id: platformEdition,
      visibility: "platform",
      stage: "初中",
      subject: "物理",
      grade: "八年级",
      title: "平台物理教材",
      relativePath: "platform/physics.pdf",
      fileName: "platform-physics.pdf",
      sizeBytes: 1024,
    },
    {
      id: privateEditionB,
      ownerOrgId: orgB,
      visibility: "org",
      stage: "初中",
      subject: "物理",
      grade: "八年级",
      title: "B 校私有教材",
      relativePath: "b/physics.pdf",
      fileName: "b-physics.pdf",
      sizeBytes: 1024,
    },
  ]);
  await db.insert(textbookSections).values([
    {
      id: platformSection,
      textbookEditionId: platformEdition,
      sectionKey: "p1",
      level: 1,
      title: "平台章节",
      orderIndex: 1,
    },
    {
      id: privateSectionB,
      textbookEditionId: privateEditionB,
      sectionKey: "b1",
      level: 1,
      title: "B 校章节",
      orderIndex: 1,
    },
  ]);
  await db.insert(contentChunks).values([
    {
      id: platformChunk,
      textbookEditionId: platformEdition,
      sectionId: platformSection,
      chunkIndex: 0,
      content: "平台教材包含综合测试关键词",
      contentHash: "platform-hash",
      charCount: 12,
    },
    {
      id: privateChunkB,
      textbookEditionId: privateEditionB,
      sectionId: privateSectionB,
      chunkIndex: 0,
      content: "B 校私有教材也包含综合测试关键词",
      contentHash: "private-hash",
      charCount: 16,
    },
  ]);
});

afterAll(async () => {
  await db
    .delete(contentChunks)
    .where(inArray(contentChunks.id, [platformChunk, privateChunkB]));
  await db
    .delete(textbookSections)
    .where(inArray(textbookSections.id, [platformSection, privateSectionB]));
  await db
    .delete(textbookEditions)
    .where(inArray(textbookEditions.id, [platformEdition, privateEditionB]));
  await db.delete(orgs).where(inArray(orgs.id, [orgA, orgB]));
});

describe("教材检索跨机构隔离", () => {
  it("A 机构只能检索平台教材", async () => {
    const results = await searchTextbookChunks({
      orgId: orgA,
      query: "综合测试",
    });
    expect(results.map((row) => row.chunkId)).toEqual([platformChunk]);
  });

  it("B 机构可以检索平台教材和自己的私有教材", async () => {
    const results = await searchTextbookChunks({
      orgId: orgB,
      query: "综合测试",
    });
    expect(new Set(results.map((row) => row.chunkId))).toEqual(
      new Set([platformChunk, privateChunkB]),
    );
  });
});
