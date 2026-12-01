/**
 * キューにあるX投稿を Buffer に「下書き」として送る。公開・予約はしない。
 *
 *   pnpm social:buffer-draft                  # approved のみ
 *   pnpm social:buffer-draft --include-review # needs_review も含める
 *
 * 事前に .env.local へ BUFFER_ACCESS_TOKEN / BUFFER_ORGANIZATION_ID /
 * BUFFER_X_CHANNEL_ID を設定する（値はGitにコミットしない）。
 */
import type { Promotion } from "../src/lib/domain";
import { bufferConfigFromEnv, createDraftPost } from "../src/lib/social/buffer";
import { readJsonFile, writeJsonAtomic } from "../src/lib/store";

const QUEUE = "promotions/queue.json";

async function main(): Promise<void> {
  const includeReview = process.argv.includes("--include-review");
  const config = bufferConfigFromEnv();
  if (!config) {
    console.error(
      "[buffer-draft] BUFFER_ACCESS_TOKEN / BUFFER_ORGANIZATION_ID / BUFFER_X_CHANNEL_ID が未設定のため停止します。",
    );
    process.exitCode = 1;
    return;
  }

  const queue = await readJsonFile<Promotion[]>(QUEUE, []);
  const targets = queue.filter(
    (item) =>
      item.channel === "x" &&
      (item.status === "approved" || (includeReview && item.status === "needs_review")),
  );

  if (targets.length === 0) {
    console.log("[buffer-draft] 対象がありません（approved が0件）");
    return;
  }

  let created = 0;
  for (const promotion of targets) {
    if (promotion.externalPostId) {
      console.log(`[skip] ${promotion.id}: Buffer 下書き作成済み`);
      continue;
    }
    const result = await createDraftPost(promotion.content, config);
    switch (result.status) {
      case "created":
        promotion.externalPostId = result.postId;
        promotion.updatedAt = new Date().toISOString();
        created += 1;
        console.log(`[draft] ${promotion.id} (${promotion.articleSlug}) -> ${result.postId ?? "id不明"}`);
        break;
      case "skipped_duplicate":
        promotion.externalPostId = result.postId;
        console.log(`[skip] ${promotion.id}: 同一本文の下書きが既にあります`);
        break;
      case "blocked":
        console.log(`[blocked] ${promotion.id}: ${result.reason}`);
        break;
      case "failed":
        console.log(`[failed] ${promotion.id}: ${result.reason}`);
        break;
    }
  }

  await writeJsonAtomic(QUEUE, queue);
  console.log(`[buffer-draft] 新規下書き ${created}件（対象 ${targets.length}件）`);
}

main().catch((error) => {
  console.error("[buffer-draft] fatal", error);
  process.exitCode = 1;
});
