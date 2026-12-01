/**
 * Search Console（検索パフォーマンス）クライアント（読み取り専用）。
 *
 * - \`GOOGLE_APPLICATION_CREDENTIALS\` があるときだけ動く。無いときは null（安全に停止）。
 * - GA4 と同じサービスアカウントを使う。スコープだけ webmasters.readonly に変える。
 * - 取得した数値はそのまま出す。0 と「未取得」を混同しない。
 */
import { createSign } from "node:crypto";
import { readFile } from "node:fs/promises";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://searchconsole.googleapis.com/webmasters/v3/sites";
const DEFAULT_SITE = "https://sougakuhikaku.com/";

export interface GscConfig {
  siteUrl: string;
  credentialsPath: string;
}

export interface GscQueryRow {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscSummary {
  range: { start: string; end: string };
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  topQueries: GscQueryRow[];
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

interface GscApiRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

/** 実行可能な GSC 設定。資格情報が無ければ null。 */
export function gscConfig(): GscConfig | null {
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!credentialsPath) return null;
  const siteUrl = process.env.GSC_SITE_URL ?? DEFAULT_SITE;
  if (!siteUrl.startsWith("http")) return null;
  return { siteUrl, credentialsPath };
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** GSC の 1 行を数値に正規化する。欠損は 0 とみなすが、欠損自体は呼び出し側で区別しない。 */
export function toQueryRow(row: GscApiRow): GscQueryRow {
  return {
    query: row.keys?.[0] ?? "(unknown)",
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
    ctr: Number(row.ctr ?? 0),
    position: Number(row.position ?? 0),
  };
}

/** 検索パフォーマンスの表示用サマリを作る。 */
export function buildSummary(
  totals: { clicks?: number; impressions?: number; ctr?: number; position?: number } | undefined,
  rows: GscApiRow[],
): Omit<GscSummary, "range"> {
  return {
    clicks: Number(totals?.clicks ?? 0),
    impressions: Number(totals?.impressions ?? 0),
    ctr: Number(totals?.ctr ?? 0),
    position: Number(totals?.position ?? 0),
    topQueries: rows.map(toQueryRow),
  };
}

async function getAccessToken(credentialsPath: string, now: Date): Promise<string> {
  const raw = await readFile(credentialsPath, "utf8");
  const parsed = JSON.parse(raw) as Partial<ServiceAccount>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("サービスアカウントJSONに client_email / private_key がありません");
  }
  const account = parsed as ServiceAccount;
  const iat = Math.floor(now.getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat,
      exp: iat + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  signer.end();
  const signature = base64url(signer.sign(account.private_key.replace(/\\n/g, "\n")));
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth2 トークン取得に失敗しました（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("OAuth2 レスポンスに access_token がありません");
  }
  return data.access_token;
}

/**
 * 検索パフォーマンスを取得する。
 * startDate / endDate は YYYY-MM-DD（GSC は Pacific Time 基準の日付）。
 */
export async function fetchGscSummary(
  config: GscConfig,
  options: { startDate: string; endDate: string; rowLimit?: number },
): Promise<GscSummary> {
  const token = await getAccessToken(config.credentialsPath, new Date());
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const endpoint = `${API}/${encodeURIComponent(config.siteUrl)}/searchAnalytics/query`;
  const call = async (dimensions: string[], rowLimit: number): Promise<GscApiRow[]> => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        startDate: options.startDate,
        endDate: options.endDate,
        dimensions,
        rowLimit,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Search Console の取得に失敗しました（HTTP ${res.status}）${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    }
    const data = (await res.json()) as { rows?: GscApiRow[] };
    return data.rows ?? [];
  };

  const totals = (await call([], 1))[0];
  const queries = await call(["query"], options.rowLimit ?? 100);
  return {
    range: { start: options.startDate, end: options.endDate },
    ...buildSummary(totals, queries),
  };
}

/** レポートには直近 days 日（当日を含む）を使う。 */
export async function loadGscForReport(
  days: number,
  now = new Date(),
): Promise<GscSummary | null | undefined> {
  const config = gscConfig();
  if (!config) return undefined;
  const endDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const start = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const startDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(start);
  try {
    return await fetchGscSummary(config, { startDate, endDate });
  } catch (error) {
    console.warn(`[gsc] 取得できませんでした: ${(error as Error).message}`);
    return null;
  }
}

/**
 * 「表示は出ているのにクリック0」のクエリを抽出する。
 * 掲載順位だけでは見えない、タイトル・説明文の改善対象を見つけるためのもの。
 */
export function findOpportunities(
  rows: readonly GscQueryRow[],
  minImpressions = 10,
): GscQueryRow[] {
  return rows
    .filter((row) => row.clicks === 0 && row.impressions >= minImpressions)
    .sort((a, b) => b.impressions - a.impressions);
}

/** Markdown 用に整形する。 */
export function formatGscSummary(summary: GscSummary): string {
  const lines: string[] = [];
  lines.push("# 検索パフォーマンス（Search Console）");
  lines.push("");
  lines.push(`- 期間: ${summary.range.start} 〜 ${summary.range.end}`);
  lines.push(
    `- 表示回数 ${summary.impressions} / クリック ${summary.clicks} / CTR ${(summary.ctr * 100).toFixed(2)}% / 平均掲載順位 ${summary.position.toFixed(1)}`,
  );
  lines.push("");
  if (summary.topQueries.length === 0) {
    lines.push("> まだ検索クエリのデータがありません。");
    return lines.join("\n");
  }
  lines.push("| クエリ | 表示 | クリック | 順位 |");
  lines.push("| --- | --- | --- | --- |");
  for (const row of summary.topQueries.slice(0, 10)) {
    lines.push(
      `| ${row.query.replace(/\|/g, "/")} | ${row.impressions} | ${row.clicks} | ${row.position.toFixed(1)} |`,
    );
  }
  return lines.join("\n");
}
