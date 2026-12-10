import { eq, inArray } from "drizzle-orm";

import { assets, db, questionAssets } from "@k12/db";

import { getSignedObjectUrl } from "./object-storage";

export type QuestionAssetView = {
  id: string;
  role: string;
  url: string | null;
  sortOrder: number;
};

/** 批量读取题目配图并签名；只对调用方已判定可见的题目 id 调用。 */
export async function loadQuestionAssetMap(
  questionIds: readonly string[],
): Promise<Map<string, QuestionAssetView[]>> {
  const ids = [...new Set(questionIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      questionId: questionAssets.questionId,
      assetId: assets.id,
      role: questionAssets.role,
      sortOrder: questionAssets.sortOrder,
      storageKey: assets.storageKey,
    })
    .from(questionAssets)
    .innerJoin(assets, eq(assets.id, questionAssets.assetId))
    .where(inArray(questionAssets.questionId, ids));

  const urlEntries = await Promise.all(
    rows.map(async (row) => {
      const url = await getSignedObjectUrl({ key: row.storageKey }).catch(
        () => null,
      );
      return [row.assetId, url] as const;
    }),
  );
  const urlMap = new Map(urlEntries);

  const result = new Map<string, QuestionAssetView[]>();
  for (const row of rows) {
    const list = result.get(row.questionId) ?? [];
    list.push({
      id: row.assetId,
      role: row.role,
      url: urlMap.get(row.assetId) ?? null,
      sortOrder: row.sortOrder,
    });
    result.set(row.questionId, list);
  }
  for (const list of result.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  return result;
}

export async function attachQuestionAssets<T extends { id: string }>(
  items: T[],
): Promise<Array<T & { assets: QuestionAssetView[] }>> {
  const map = await loadQuestionAssetMap(items.map((item) => item.id));
  return items.map((item) => ({
    ...item,
    assets: map.get(item.id) ?? [],
  }));
}
