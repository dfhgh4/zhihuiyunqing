import { describe, expect, it } from "vitest";

import {
  computeContentVersion,
  computeSectionHashes,
  computeStructureHash,
  decideApplyMode,
  readPreviousContentVersion,
  reconcileVerifiedMappings,
  sectionContentHash,
  type ContentVersionInfo,
} from "../src/etl/textbook-content-version";

const counts = { sections: 2, chunks: 3, mappings: 2, knowledgePoints: 10 };

function versionInput(overrides: Partial<Parameters<typeof computeContentVersion>[0]> = {}) {
  return {
    sourceSha256: "a".repeat(64),
    extractorHash: "extractor-v1",
    structureHash: "structure-v1",
    counts,
    builtAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("内容版本", () => {
  it("相同输入得到相同版本，builtAt 不影响版本", () => {
    const first = computeContentVersion(versionInput());
    const second = computeContentVersion(
      versionInput({ builtAt: "2030-01-01T00:00:00.000Z" }),
    );
    expect(second.version).toBe(first.version);
    expect(second.version).toHaveLength(64);
  });

  it("源文件、解析器、映射规则或结构变化都会产生新版本", () => {
    const base = computeContentVersion(versionInput()).version;
    expect(
      computeContentVersion(versionInput({ sourceSha256: "b".repeat(64) })).version,
    ).not.toBe(base);
    expect(
      computeContentVersion(versionInput({ parserVersion: "parser@3" })).version,
    ).not.toBe(base);
    expect(
      computeContentVersion(versionInput({ mappingRulesVersion: "rules@3" })).version,
    ).not.toBe(base);
    expect(
      computeContentVersion(versionInput({ extractorHash: "extractor-v2" })).version,
    ).not.toBe(base);
    expect(
      computeContentVersion(versionInput({ structureHash: "structure-v2" })).version,
    ).not.toBe(base);
  });

  it("结构 hash 与映射顺序无关", () => {
    const sections = [
      {
        key: "ch1-1",
        parentKey: null,
        level: 1,
        number: "1",
        title: "第一章",
        pageStart: 1,
        pageEnd: 2,
        pdfPageStart: 5,
        pdfPageEnd: 6,
        orderIndex: 1,
        kind: "chapter",
      },
    ];
    const chunks = [{ sectionKey: "ch1-1", chunkIndex: 0, contentHash: "c1" }];
    const first = computeStructureHash({
      sections,
      chunks,
      mappings: [
        { knowledgePointId: "kp-b", sectionKey: "ch1-1", confidence: "0.9", method: "rule_exact" },
        { knowledgePointId: "kp-a", sectionKey: "ch1-1", confidence: "0.9", method: "rule_exact" },
      ],
    });
    const second = computeStructureHash({
      sections,
      chunks,
      mappings: [
        { knowledgePointId: "kp-a", sectionKey: "ch1-1", confidence: "0.9", method: "rule_exact" },
        { knowledgePointId: "kp-b", sectionKey: "ch1-1", confidence: "0.9", method: "rule_exact" },
      ],
    });
    expect(second).toBe(first);
  });
});

describe("章节内容指纹", () => {
  it("同一章节的指纹与 chunk 顺序无关", () => {
    const a = sectionContentHash([
      { chunkIndex: 1, contentHash: "b" },
      { chunkIndex: 0, contentHash: "a" },
    ]);
    const b = sectionContentHash([
      { chunkIndex: 0, contentHash: "a" },
      { chunkIndex: 1, contentHash: "b" },
    ]);
    expect(b).toBe(a);
  });

  it("PDF 修改后目标章节指纹变化", () => {
    const before = computeSectionHashes([
      { sectionKey: "s1", chunkIndex: 0, contentHash: "old" },
    ]);
    const after = computeSectionHashes([
      { sectionKey: "s1", chunkIndex: 0, contentHash: "new" },
    ]);
    expect(after.get("s1")).not.toBe(before.get("s1"));
  });
});

describe("已验证映射复核（修改 PDF 后重建）", () => {
  const verified = [
    {
      id: "m-keep",
      knowledgePointId: "kp-1",
      sectionKey: "s1",
      sectionContentHash: "hash-s1-v1",
    },
    {
      id: "m-change",
      knowledgePointId: "kp-2",
      sectionKey: "s2",
      sectionContentHash: "hash-s2-v1",
    },
    {
      id: "m-removed",
      knowledgePointId: "kp-3",
      sectionKey: "s3",
      sectionContentHash: "hash-s3-v1",
    },
    {
      id: "m-legacy",
      knowledgePointId: "kp-4",
      sectionKey: "s1",
      sectionContentHash: null,
    },
  ];

  it("只保留目标章节内容未变的映射，其余标记复核或删除", () => {
    const next = new Map([
      ["s1", "hash-s1-v1"],
      ["s2", "hash-s2-v2"],
    ]);
    const result = reconcileVerifiedMappings({ verified, nextSectionHashes: next });
    expect(result.total).toBe(4);
    expect(result.kept.map((item) => item.id)).toEqual(["m-keep"]);
    expect(result.needsReview.map((item) => [item.id, item.reason])).toEqual([
      ["m-change", "content_changed"],
      ["m-legacy", "fingerprint_missing"],
    ]);
    expect(result.removed.map((item) => [item.id, item.reason])).toEqual([
      ["m-removed", "section_removed"],
    ]);
    expect(result.needsReview[0]?.previousContentHash).toBe("hash-s2-v1");
    expect(result.needsReview[0]?.nextContentHash).toBe("hash-s2-v2");
  });

  it("章节整体未变时保留全部映射", () => {
    const next = new Map([
      ["s1", "hash-s1-v1"],
      ["s2", "hash-s2-v1"],
      ["s3", "hash-s3-v1"],
    ]);
    const result = reconcileVerifiedMappings({
      verified: verified.filter((item) => item.id !== "m-legacy"),
      nextSectionHashes: next,
    });
    expect(result.kept).toHaveLength(3);
    expect(result.needsReview).toHaveLength(0);
    expect(result.removed).toHaveLength(0);
  });
});

describe("幂等重跑决策", () => {
  const next: Pick<ContentVersionInfo, "version" | "counts"> = {
    version: "v2",
    counts: { sections: 10, chunks: 100, mappings: 20, knowledgePoints: 30 },
  };

  it("内容版本与库内计数一致时跳过", () => {
    expect(
      decideApplyMode({
        force: false,
        previous: next,
        next,
        existingCounts: { sections: 10, chunks: 100 },
      }),
    ).toEqual({ mode: "skip", reason: "content_version_unchanged" });
  });

  it("版本变化、计数缺失或强制运行时重建", () => {
    expect(
      decideApplyMode({
        force: false,
        previous: { ...next, version: "v1" },
        next,
        existingCounts: { sections: 10, chunks: 100 },
      }).mode,
    ).toBe("apply");
    expect(
      decideApplyMode({
        force: false,
        previous: next,
        next,
        existingCounts: { sections: 10, chunks: 99 },
      }),
    ).toEqual({ mode: "apply", reason: "stored_counts_mismatch" });
    expect(
      decideApplyMode({ force: false, previous: null, next, existingCounts: null }),
    ).toEqual({ mode: "apply", reason: "no_previous_version" });
    expect(
      decideApplyMode({
        force: true,
        previous: next,
        next,
        existingCounts: { sections: 10, chunks: 100 },
      }),
    ).toEqual({ mode: "apply", reason: "forced" });
  });
});

describe("读取历史内容版本", () => {
  it("兼容缺失/损坏 metadata", () => {
    expect(readPreviousContentVersion(null)).toBeNull();
    expect(readPreviousContentVersion({})).toBeNull();
    expect(readPreviousContentVersion({ contentVersion: { version: "v1" } })).toBeNull();
    expect(
      readPreviousContentVersion({
        contentVersion: { version: "v1", counts: { sections: 1, chunks: 2 } },
      }),
    ).toEqual({
      version: "v1",
      counts: { sections: 1, chunks: 2, mappings: 0, knowledgePoints: 0 },
    });
  });
});
