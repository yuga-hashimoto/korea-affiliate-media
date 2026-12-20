import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

interface GeneratedRecord {
  topicId: string;
  provider?: string;
  model?: string;
}

/**
 * Content Bot の OPENROUTER_API_KEY 未設定時はモックで記事下書きを作っていた。
 * モックは表示確認用の骨組みで記事ではないため、コミットに含まれないことを検査する。
 * （2026-12-20: 実際にモック下書きが main に 11 本マージされていた）
 */
describe("生成記事レコード", () => {
  const raw = readFileSync(
    path.join(process.cwd(), "content/generated/articles.json"),
    "utf8",
  );
  const records =
    (JSON.parse(raw) as { records?: GeneratedRecord[] }).records ?? [];

  it("モック生成の下書きをコミットに含めない", () => {
    const mockRecords = records.filter(
      (record) =>
        record.provider === "mock" || record.model === "mock-provider",
    );
    expect(mockRecords.map((record) => record.topicId)).toEqual([]);
  });
});
