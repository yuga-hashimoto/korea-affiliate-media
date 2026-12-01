import { afterEach, describe, expect, it } from "vitest";
import {
  buildSummary,
  findOpportunities,
  formatGscSummary,
  gscConfig,
  toQueryRow,
  type GscSummary,
} from "@/lib/analytics/gsc";

describe("gscConfig", () => {
  const saved = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const savedSite = process.env.GSC_SITE_URL;

  afterEach(() => {
    process.env.GOOGLE_APPLICATION_CREDENTIALS = saved;
    process.env.GSC_SITE_URL = savedSite;
  });

  it("資格情報が無ければ null（安全に停止）", () => {
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    expect(gscConfig()).toBeNull();
  });

  it("資格情報があれば既定のサイトURLを使う", () => {
    process.env.GOOGLE_APPLICATION_CREDENTIALS = "/tmp/sa.json";
    delete process.env.GSC_SITE_URL;
    expect(gscConfig()).toEqual({
      siteUrl: "https://sougakuhikaku.com/",
      credentialsPath: "/tmp/sa.json",
    });
  });

  it("http で始まらないサイトURLは無効", () => {
    process.env.GOOGLE_APPLICATION_CREDENTIALS = "/tmp/sa.json";
    process.env.GSC_SITE_URL = "sougakuhikaku.com";
    expect(gscConfig()).toBeNull();
  });
});

describe("toQueryRow / buildSummary", () => {
  it("欠損値は0として扱い、クエリ名は unknown", () => {
    expect(toQueryRow({})).toEqual({
      query: "(unknown)",
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
    });
  });

  it("合計と上位クエリをそのまま保持する", () => {
    const summary = buildSummary(
      { clicks: 13, impressions: 961, ctr: 0.0135, position: 16.6 },
      [{ keys: ["ソウル ホテル"], clicks: 2, impressions: 30, ctr: 0.06, position: 8 }],
    );
    expect(summary.clicks).toBe(13);
    expect(summary.impressions).toBe(961);
    expect(summary.topQueries[0]?.query).toBe("ソウル ホテル");
  });
});

describe("findOpportunities", () => {
  it("表示10回以上・クリック0だけを表示回数の降順で返す", () => {
    const rows = [
      { query: "a", clicks: 0, impressions: 12, ctr: 0, position: 9 },
      { query: "b", clicks: 0, impressions: 3, ctr: 0, position: 9 },
      { query: "c", clicks: 1, impressions: 50, ctr: 0.02, position: 5 },
      { query: "d", clicks: 0, impressions: 40, ctr: 0, position: 12 },
    ];
    expect(findOpportunities(rows).map((row) => row.query)).toEqual(["d", "a"]);
  });

  it("しきい値を指定できる", () => {
    const rows = [{ query: "a", clicks: 0, impressions: 5, ctr: 0, position: 9 }];
    expect(findOpportunities(rows, 5)).toHaveLength(1);
    expect(findOpportunities(rows, 6)).toHaveLength(0);
  });
});

describe("formatGscSummary", () => {
  const summary: GscSummary = {
    range: { start: "2026-11-03", end: "2026-12-01" },
    clicks: 13,
    impressions: 961,
    ctr: 0.0135,
    position: 16.6,
    topQueries: [
      { query: "南大門 夜", clicks: 1, impressions: 1, ctr: 1, position: 11 },
      { query: "a|b", clicks: 0, impressions: 2, ctr: 0, position: 30 },
    ],
  };

  it("期間・合計・クエリ表を出す", () => {
    const md = formatGscSummary(summary);
    expect(md).toContain("2026-11-03 〜 2026-12-01");
    expect(md).toContain("表示回数 961");
    expect(md).toContain("CTR 1.35%");
    expect(md).toContain("南大門 夜");
  });

  it("クエリに含まれる | を表の区切りとして壊さない", () => {
    expect(formatGscSummary(summary)).toContain("a/b");
  });

  it("クエリが無いときはその旨を出す", () => {
    const md = formatGscSummary({ ...summary, topQueries: [] });
    expect(md).toContain("まだ検索クエリのデータがありません");
  });
});
