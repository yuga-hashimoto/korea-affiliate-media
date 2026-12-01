import { describe, expect, it } from "vitest";
import { composeSocialText, buildSocialDraft } from "@/lib/social/drafts";
import type { Article } from "@/lib/domain";

const base = {
  title: "明洞の歩き方｜初めてのソウルで泊まるなら",
  description:
    "ソウルの明洞エリアを、食事・買い物・ホテル選び・移動の観点から紹介。初めてのソウル旅行で明洞を拠点にするメリットと注意点をまとめます。",
  category: "seoul" as const,
  url: "https://sougakuhikaku.com/articles/myeongdong-guide",
};

describe("composeSocialText", () => {
  it("280文字以内で URL・ハッシュタグを含む", () => {
    const text = composeSocialText({ ...base, variantSalt: "myeongdong-guide" });
    expect(text.length).toBeLessThanOrEqual(280);
    expect(text).toContain(base.url);
    expect(text).toContain("#ソウル");
    expect(text).not.toContain("PR");
  });

  it("見出しは「｜」より前だけを使い、フックで始まる", () => {
    const text = composeSocialText({ ...base, variantSalt: "myeongdong-guide" });
    expect(text.startsWith("明洞の歩き方")).toBe(true);
    expect(text.split("\n")[0]).toMatch(/[?。]/);
    expect(text).not.toContain("初めてのソウルで泊まるなら");
  });

  it("記事ごとに締めの一言が変わる", () => {
    const a = composeSocialText({ ...base, variantSalt: "myeongdong-guide" });
    const b = composeSocialText({ ...base, variantSalt: "hongdae-guide" });
    expect(a).not.toBe(b);
  });

  it("要約が長くても280文字に収める", () => {
    const long = "あ".repeat(400);
    const text = composeSocialText({ ...base, description: long, variantSalt: "x" });
    expect(text.length).toBeLessThanOrEqual(280);
    expect(text).toContain(base.url);
  });
});

describe("buildSocialDraft", () => {
  const article: Article = {
    slug: "seoul-hotel-area-guide",
    title: "ソウルのホテル選び｜エリア別の特徴と予約前チェック",
    description:
      "ソウルのホテルを選ぶときに見るべきポイントを整理。明洞・弘大・江南などエリアの特徴、税・キャンセル条件・空港アクセスの確認方法をまとめます。",
    category: "hotel",
    status: "published",
    aiGenerated: true,
    reviewedAt: "2026-11-11T00:00:00.000Z",
    publishedAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
    evidenceIds: [],
    sections: [],
    faq: [],
    related: [],
    tags: [],
    hubPath: null,
    imageAlt: null,
  };

  it("カテゴリに合ったハッシュタグを付ける", () => {
    const draft = buildSocialDraft({ article, siteUrl: "https://sougakuhikaku.com" });
    expect(draft.ok).toBe(true);
    expect(draft.text).toContain("#韓国ホテル");
  });
});
