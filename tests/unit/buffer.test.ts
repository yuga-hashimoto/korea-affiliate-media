import { describe, expect, it } from "vitest";
import {
  checkPostableText,
  createDraftPost,
  schedulePost,
  type BufferConfig,
} from "@/lib/social/buffer";

const TEXT = "【韓国旅行ノート】テスト記事\nhttps://sougakuhikaku.com/articles/x\n#韓国旅行\nPR";

function configWith(calls: { query: string; variables?: Record<string, unknown> }[]): BufferConfig {
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    calls.push({ query: body.query, variables: body.variables });
    if (body.query.includes("createPost")) {
      return new Response(JSON.stringify({ data: { createPost: { __typename: "PostActionSuccess" } } }));
    }
    const isAfterCreate = calls.some((call) => call.query.includes("createPost"));
    return new Response(
      JSON.stringify({
        data: {
          posts: {
            edges: isAfterCreate
              ? [{ node: { id: "post-1", status: "draft", text: TEXT } }]
              : [],
          },
        },
      }),
    );
  }) as unknown as typeof fetch;

  return {
    accessToken: "test-token",
    organizationId: "org-1",
    xChannelId: "channel-1",
    fetchImpl,
  };
}

describe("checkPostableText", () => {
  it("公開URL・280文字以内なら通す", () => {
    expect(checkPostableText(TEXT)).toBeNull();
  });

  it("localhost のURLを拒否する", () => {
    const text = "【韓国旅行ノート】テスト\nhttp://localhost:3000/articles/x\nPR";
    expect(checkPostableText(text)).toContain("公開URLではないリンク");
  });
});

describe("createDraftPost", () => {
  it("下書きモード（saveToDraft）で作成し、公開はしない", async () => {
    const calls: { query: string; variables?: Record<string, unknown> }[] = [];
    const result = await createDraftPost(TEXT, configWith(calls));

    expect(result).toEqual({ status: "created", postId: "post-1" });
    const mutation = calls.find((call) => call.query.includes("createPost"));
    const input = (mutation?.variables as { input?: Record<string, unknown> })?.input;
    expect(input?.saveToDraft).toBe(true);
    expect(input?.mode).toBe("addToQueue");
    expect(input?.schedulingType).toBe("automatic");
    expect(mutation?.query).not.toMatch(/shareNow/);
  });

  it("同一本文の下書きがあれば作成しない", async () => {
    const calls: { query: string; variables?: Record<string, unknown> }[] = [];
    const base = configWith(calls);
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          data: { posts: { edges: [{ node: { id: "post-9", status: "draft", text: TEXT } }] } },
        }),
      )) as unknown as typeof fetch;

    const result = await createDraftPost(TEXT, { ...base, fetchImpl });
    expect(result).toEqual({ status: "skipped_duplicate", postId: "post-9" });
  });

  it("localhost のリンクは送信しない", async () => {
    const calls: { query: string; variables?: Record<string, unknown> }[] = [];
    const result = await createDraftPost(
      "【韓国旅行ノート】テスト\nhttp://localhost:3000/articles/x\nPR",
      configWith(calls),
    );
    expect(result.status).toBe("blocked");
    expect(calls).toHaveLength(0);
  });
});

describe("schedulePost", () => {
  it("予約モード（customScheduled）で dueAt を送る", async () => {
    const calls: { query: string; variables?: Record<string, unknown> }[] = [];
    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const result = await schedulePost(TEXT, configWith(calls), dueAt);

    expect(result.status).toBe("scheduled");
    const mutation = calls.find((call) => call.query.includes("createPost"));
    const input = (mutation?.variables as { input?: Record<string, unknown> })?.input;
    expect(input?.mode).toBe("customScheduled");
    expect(input?.dueAt).toBe(dueAt.toISOString());
    expect(input?.saveToDraft).toBeUndefined();
  });

  it("過去の時刻は予約しない", async () => {
    const calls: { query: string; variables?: Record<string, unknown> }[] = [];
    const result = await schedulePost(TEXT, configWith(calls), new Date(Date.now() - 1000));
    expect(result.status).toBe("blocked");
    expect(calls).toHaveLength(0);
  });
});
