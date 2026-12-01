/**
 * キューにあるX投稿を Buffer に「予約投稿」する（1日1本、JST 20:00）。
 *
 *   pnpm social:schedule            # 予約（既定: 1日1本）
 *   pnpm social:schedule --dry-run  # 予定時刻の確認だけ
 *
 * 事前に .env.local へ BUFFER_ACCESS_TOKEN / BUFFER_ORGANIZATION_ID /
 * BUFFER_X_CHANNEL_ID を設定する（値はGitにコミットしない）。
 */
import type { Promotion } from "../src/lib/domain";
import {
  bufferConfigFromEnv,
  listScheduledSlots,
  schedulePost,
} from "../src/lib/social/buffer";
import { readJsonFile, writeJsonAtomic } from "../src/lib/store";

const QUEUE = "promotions/queue.json";
const SLOT_HOUR_JST = 20;
const MAX_PER_RUN = Number(process.env.SOCIAL_SCHEDULE_PER_RUN ?? "1");

/** JST の指定時刻を UTC の Date にする（DST なし） */
export function jstSlot(daysAhead: number, now: Date = new Date(), hour = SLOT_HOUR_JST): Date {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const utcMs = Date.UTC(
    jst.getUTCFullYear(),
    jst.getUTCMonth(),
    jst.getUTCDate() + daysAhead,
    hour - 9,
    0,
    0,
  );
  return new Date(utcMs);
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const config = bufferConfigFromEnv();
  if (!config) {
    console.error(
      "[social:schedule] BUFFER_ACCESS_TOKEN / BUFFER_ORGANIZATION_ID / BUFFER_X_CHANNEL_ID が未設定のため停止します。",
    );
    process.exitCode = 1;
    return;
  }

  const queue = await readJsonFile<Promotion[]>(QUEUE, []);
  const pending = queue.filter(
    (item) =>
      item.channel === "x" &&
      item.externalPostId === null &&
      (item.status === "needs_review" || item.status === "approved"),
  );

  if (pending.length === 0) {
    console.log("[social:schedule] 予約対象がありません");
    return;
  }

  const targets = pending.slice(0, MAX_PER_RUN);
  const taken = new Set(await listScheduledSlots(config).catch(() => [] as string[]));
  let scheduled = 0;

  for (const [index, promotion] of targets.entries()) {
    // 今日の枠がまだ先なら今日、埋まっていれば翌日以降へ（1日1本）
    let daysAhead = index;
    let slot = jstSlot(daysAhead);
    const earliest = Date.now() + 60 * 60 * 1000; // 1時間以内の枠は作らない
    while (slot.getTime() <= earliest || taken.has(slot.toISOString())) {
      daysAhead += 1;
      slot = jstSlot(daysAhead);
    }
    taken.add(slot.toISOString());

    if (dryRun) {
      console.log(`[dry-run] ${promotion.id} -> ${slot.toISOString()}`);
      continue;
    }

    const result = await schedulePost(promotion.content, config, slot);
    if (result.status === "scheduled") {
      promotion.externalPostId = result.postId;
      promotion.scheduledAt = result.dueAt;
      promotion.status = "scheduled";
      promotion.updatedAt = new Date().toISOString();
      scheduled += 1;
      console.log(`[scheduled] ${promotion.id} (${promotion.articleSlug}) -> ${result.dueAt}`);
    } else {
      console.log(`[${result.status}] ${promotion.id}: ${result.reason}`);
    }
  }

  if (!dryRun) await writeJsonAtomic(QUEUE, queue);
  console.log(`[social:schedule] 予約 ${scheduled}件（対象 ${targets.length}件 / 残 ${pending.length - scheduled}件）`);
}

main().catch((error) => {
  console.error("[social:schedule] fatal", error);
  process.exitCode = 1;
});
