import { describe, expect, it } from "vitest";

import {
  matchMisconceptions,
  normalizeMisconceptionRules,
  type MisconceptionCandidate,
} from "../src/misconceptions";

function candidate(overrides: Partial<MisconceptionCandidate> = {}): MisconceptionCandidate {
  return {
    id: "m1",
    knowledgePointId: "kp-1",
    label: "符号混淆",
    description: "把减法当作加法处理。",
    remediation: "先复习相反数与减法法则。",
    source: "seed",
    evidenceRules: [{ kind: "wrong_answer_includes", value: "-" }],
    ...overrides,
  };
}

describe("normalizeMisconceptionRules", () => {
  it("只保留已知规则并丢弃非法输入", () => {
    expect(
      normalizeMisconceptionRules([
        { kind: "wrong_answer_equals", value: "0" },
        { kind: "wrong_answer_includes", value: "符号" },
        { kind: "wrong_attempt_on_kp" },
        { kind: "unknown" },
        null,
        "x",
        { kind: "wrong_answer_equals" },
      ]),
    ).toEqual([
      { kind: "wrong_answer_equals", value: "0" },
      { kind: "wrong_answer_includes", value: "符号" },
      { kind: "wrong_attempt_on_kp" },
    ]);
    expect(normalizeMisconceptionRules(null)).toEqual([]);
  });
});

describe("matchMisconceptions", () => {
  it("按错误作答命中规则，并对同一错因去重", () => {
    const matches = matchMisconceptions({
      misconceptions: [
        candidate(),
        candidate({ id: "m2", knowledgePointId: "kp-2", label: "计算顺序" }),
      ],
      wrongAttempts: [
        { kpId: "kp-1", answer: "-3" },
        { kpId: "kp-1", answer: "5" },
      ],
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      id: "m1",
      kpId: "kp-1",
      matchedBy: "wrong_answer_includes",
    });
  });

  it("视为整体的 wrong_attempt_on_kp 在知识点有错误作答时命中", () => {
    const matches = matchMisconceptions({
      misconceptions: [
        candidate({ evidenceRules: [{ kind: "wrong_attempt_on_kp" }] }),
      ],
      wrongAttempts: [{ kpId: "kp-1", answer: { value: "任意" } }],
    });
    expect(matches.map((item) => item.matchedBy)).toEqual(["wrong_attempt_on_kp"]);
  });

  it("知识点没有错误作答时不匹配，未验证错因也不匹配", () => {
    const matches = matchMisconceptions({
      misconceptions: [candidate()],
      wrongAttempts: [{ kpId: "kp-2", answer: "-3" }],
    });
    expect(matches).toEqual([]);
  });

  it("规则为空时不匹配，且不改变输入顺序", () => {
    const matches = matchMisconceptions({
      misconceptions: [
        candidate({ id: "empty", evidenceRules: [] }),
        candidate({ id: "second", label: "第二" }),
        candidate({ id: "first", label: "第一" }),
      ],
      wrongAttempts: [{ kpId: "kp-1", answer: "-1" }],
    });
    expect(matches.map((item) => item.id)).toEqual(["second", "first"]);
  });
});
