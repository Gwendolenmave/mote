import { createHash } from "node:crypto";

import type { DiscoveredWorldItem, FetchedWorldItem } from "./domain.js";
import { safeFetch, type SafeFetchReceipt } from "./safe-http.js";

export const PUBLIC_HTML_EXTRACTOR_VERSION = "plain-html-v1" as const;
export const PUBLIC_FEED_DISCOVERY_VERSION = "rss-atom-v1" as const;

export type FetchText = (url: string) => Promise<SafeFetchReceipt>;

export type BodyReadResult =
  | { kind: "body"; item: FetchedWorldItem }
  | { kind: "unavailable"; reason: "fetch_incomplete" | "not_html" | "no_extractable_text"; receipt: SafeFetchReceipt };

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalizePublicUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) url.port = "";
  return url.toString();
}

export function stableSourceId(rawUrl: string): string {
  return `url:${hash(canonicalizePublicUrl(rawUrl))}`;
}


export const PUBLIC_READING_WINDOW_CHARS = 6_000 as const;

function safeWindowEnd(text: string, start: number, proposed: number): number {
  let end = Math.min(text.length, proposed);
  if (
    end > start &&
    end < text.length &&
    /[\uD800-\uDBFF]/u.test(text[end - 1] ?? "") &&
    /[\uDC00-\uDFFF]/u.test(text[end] ?? "")
  ) {
    end -= 1;
  }
  return Math.max(start + 1, end);
}

export function splitPublicReadingWindows(
  text: string,
  versionId: string,
  maxChars = PUBLIC_READING_WINDOW_CHARS,
): readonly {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}[] {
  if (!Number.isSafeInteger(maxChars) || maxChars < 256) {
    throw new Error("public_reading_window_size_invalid");
  }

  const windows: Array<{
    id: string;
    start: number;
    end: number;
    text: string;
  }> = [];

  let start = 0;
  while (start < text.length) {
    const hardEnd = safeWindowEnd(text, start, start + maxChars);
    let end = hardEnd;

    if (hardEnd < text.length) {
      const minimumSoftBreak = start + Math.floor(maxChars * 0.6);
      const chunk = text.slice(start, hardEnd);
      const newline = chunk.lastIndexOf("\n");
      const space = chunk.lastIndexOf(" ");
      const soft = Math.max(newline, space);
      if (soft >= minimumSoftBreak - start) {
        end = safeWindowEnd(text, start, start + soft + 1);
      }
    }

    const body = text.slice(start, end);
    windows.push({
      id: `${versionId}:${start}-${end}`,
      start,
      end,
      text: body,
    });
    start = end;
  }

  return windows;
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .trim();
}

function tag(block: string, names: readonly string[]): string | undefined {
  for (const name of names) {
    const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i"));
    if (match?.[1]) return decodeXml(match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
  }
  return undefined;
}

function linkFromBlock(block: string): string | undefined {
  const atom = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/i)?.[1];
  if (atom) return decodeXml(atom);
  return tag(block, ["link"]);
}

export function parsePublicFeed(xml: string, feedUrl: string, limit = 12): readonly DiscoveredWorldItem[] {
  const blocks = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((match) => match[2] ?? "");
  const seen = new Set<string>();
  const items: DiscoveredWorldItem[] = [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const link = linkFromBlock(block);
    const title = tag(block, ["title"]);
    if (!link || !title) continue;
    let absolute: string;
    try { absolute = canonicalizePublicUrl(new URL(link, feedUrl).toString()); } catch { continue; }
    const sourceId = stableSourceId(absolute);
    if (seen.has(sourceId)) continue;
    seen.add(sourceId);
    const snippet = tag(block, ["description", "summary", "content"]);
    const publishedAt = tag(block, ["pubDate", "published", "updated"]);
    const materialState = snippet ? "snippet_only" as const : "metadata_only" as const;
    items.push({
      state: "discovered",
      materialState,
      sourceId,
      versionId: `discovery:${hash(JSON.stringify([PUBLIC_FEED_DISCOVERY_VERSION, absolute, title, snippet ?? "", publishedAt ?? ""]))}`,
      originalUrl: absolute,
      title,
      ...(snippet ? { snippet } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    });
  }
  return items;
}

export async function discoverPublicFeed(feedUrl: string, options: { limit?: number; fetchText?: FetchText } = {}): Promise<readonly DiscoveredWorldItem[]> {
  const receipt = await (options.fetchText ?? ((url) => safeFetch(url)))(feedUrl);
  if (receipt.statusCode < 200 || receipt.statusCode >= 300) throw new Error("feed_http_error");
  if (receipt.completeness !== "complete") return [];
  if (receipt.contentType !== "application/xml" && receipt.contentType !== "text/xml" && receipt.contentType !== "application/rss+xml" && receipt.contentType !== "application/atom+xml") return [];
  return parsePublicFeed(receipt.text, receipt.finalUrl, options.limit ?? 12);
}

export function extractOrdinaryHtml(html: string): string {
  return decodeXml(html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|article|section|main|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .replace(/\n{3,}/g, "\n\n"));
}

export async function fetchPublicHtmlBody(candidate: DiscoveredWorldItem, options: { fetchText?: FetchText; fetchedAt?: string } = {}): Promise<BodyReadResult> {
  const receipt = await (options.fetchText ?? ((url) => safeFetch(url)))(candidate.originalUrl);
  if (receipt.statusCode < 200 || receipt.statusCode >= 300) throw new Error("article_http_error");
  if (receipt.contentType !== "text/html" && receipt.contentType !== "application/xhtml+xml") {
    return { kind: "unavailable", reason: "not_html", receipt };
  }
  if (receipt.completeness === "unsupported" || receipt.completeness === "incomplete") {
    return { kind: "unavailable", reason: "fetch_incomplete", receipt };
  }
  const text = extractOrdinaryHtml(receipt.text);
  if (!text) return { kind: "unavailable", reason: "no_extractable_text", receipt };
  const contentHash = hash(text);
  const versionId = `sv_${hash(`${candidate.sourceId}\u0000${contentHash}`).slice(0, 32)}`;
  const windows = splitPublicReadingWindows(text, versionId);
  return {
    kind: "body",
    item: {
      state: "fetched",
      materialState: receipt.completeness === "complete" ? "body_available" : "body_truncated",
      sourceId: candidate.sourceId,
      versionId,
      originalUrl: candidate.originalUrl,
      finalUrl: receipt.finalUrl,
      title: candidate.title,
      ...(candidate.publishedAt ? { publishedAt: candidate.publishedAt } : {}),
      ...(candidate.snippet ? { snippet: candidate.snippet } : {}),
      fetchedAt: options.fetchedAt ?? new Date().toISOString(),
      contentHash,
      extractorVersion: PUBLIC_HTML_EXTRACTOR_VERSION,
      windows,
    },
  };
}
