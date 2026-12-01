/**
 * Search Console の検索パフォーマンスを表示する（読み取り専用）。
 * 資格情報が無いときは取得せずに「スキップ」と表示する。
 */
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import {
  findOpportunities,
  formatGscSummary,
  gscConfig,
  loadGscForReport,
} from "../src/lib/analytics/gsc";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const days = Number(arg("--days") ?? "28");
  const asJson = process.argv.includes("--json");

  if (process.argv.includes("--save")) {
    const summary = await loadGscForReport(days);
    if (summary === undefined) {
      console.log("Search Console が未設定のためスキップしました（数値は推測しません）。");
      return;
    }
    if (summary === null) {
      console.log("Search Console を取得できませんでした（数値は推測しません）。");
      return;
    }
    const dir = path.join(process.env.DATA_DIR ?? path.join(process.cwd(), "var"), "reports");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "gsc-performance.json"), JSON.stringify(summary, null, 2), "utf8");
    const md = formatGscSummary(summary);
    await writeFile(path.join(dir, "gsc-performance.md"), md, "utf8");
    console.log(md);
    return;
  }

  const config = gscConfig();
  if (!config) {
    console.log("Search Console が未設定のためスキップしました（GOOGLE_APPLICATION_CREDENTIALS が必要）。");
    return;
  }
  const summary = await loadGscForReport(days);
  if (!summary) {
    console.log("Search Console を取得できませんでした（数値は推測しません）。");
    return;
  }
  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(formatGscSummary(summary));

  if (process.argv.includes("--opportunities")) {
    const opportunities = findOpportunities(summary.topQueries);
    console.log("");
    console.log("## 改善候補（表示は出ているがクリック0のクエリ）");
    if (opportunities.length === 0) {
      console.log("> 該当なし（表示10回以上・クリック0のクエリはありません）。");
    } else {
      for (const row of opportunities) {
        console.log(
          `- ${row.query}: ${row.impressions}表示 / 平均${row.position.toFixed(1)}位`,
        );
      }
    }
  }
}

main().catch((error) => {
  console.error("[gsc] fatal", error);
  process.exitCode = 1;
});
