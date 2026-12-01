/**
 * Search Console の検索パフォーマンスを表示する（読み取り専用）。
 * 資格情報が無いときは取得せずに「スキップ」と表示する。
 */
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { formatGscSummary, gscConfig, loadGscForReport } from "../src/lib/analytics/gsc";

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
}

main().catch((error) => {
  console.error("[gsc] fatal", error);
  process.exitCode = 1;
});
