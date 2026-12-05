import { createHash } from "node:crypto";

import type {
  MoteWorldSearchPort,
  MoteWorldSearchResult,
} from "../../core/ports/world-search.js";
import { canonicalizePublicUrl } from "./public-html.js";

export type MoteSearchFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

function idFor(url: string): string {
  return "search-" +
    createHash("sha256").update(url, "utf8").digest("hex").slice(0, 32);
}

function bounded(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text.length === 0) return undefined;
  return Array.from(text).slice(0, max).join("");
}

export class SearxngMoteWorldSearch implements MoteWorldSearchPort {
  readonly backend = "searxng";
  private readonly endpoint: string;
  private readonly fetchImpl: MoteSearchFetch;

  constructor(private readonly options: {
    readonly endpoint: string;
    readonly timeoutMs?: number;
    readonly fetchImpl?: MoteSearchFetch;
  }) {
    const url = new URL(options.endpoint);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
      throw new Error("mote_search_endpoint_invalid");
    }
    this.endpoint = url.toString();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async search(input: {
    readonly query: string;
    readonly limit: number;
  }): Promise<readonly MoteWorldSearchResult[]> {
    const query = input.query.trim();
    if (query.length === 0 || query.length > 1000) {
      throw new Error("mote_search_query_invalid");
    }
    if (
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 50
    ) {
      throw new Error("mote_search_limit_invalid");
    }

    const timeoutMs = this.options.timeoutMs ?? 15_000;
    if (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 250 ||
      timeoutMs > 120_000
    ) {
      throw new Error("mote_search_timeout_invalid");
    }

    const url = new URL(this.endpoint);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("safesearch", "1");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          accept: "application/json",
          "accept-encoding": "identity",
        },
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("mote_search_http_" + String(response.status));
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("mote_search_response_type_invalid");
      }
      const text = await response.text();
      if (text.length > 2 * 1024 * 1024) {
        throw new Error("mote_search_response_too_large");
      }

      let payload: unknown;
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        throw new Error("mote_search_response_json_invalid");
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        Array.isArray(payload) ||
        !Array.isArray((payload as Record<string, unknown>)["results"])
      ) {
        throw new Error("mote_search_response_invalid");
      }

      const seen = new Set<string>();
      const results: MoteWorldSearchResult[] = [];
      for (
        const raw of
          (payload as { results: unknown[] }).results
      ) {
        if (
          typeof raw !== "object" ||
          raw === null ||
          Array.isArray(raw)
        ) {
          continue;
        }
        const record = raw as Record<string, unknown>;
        const title = bounded(record["title"], 256);
        const rawUrl = bounded(record["url"], 2048);
        if (title === undefined || rawUrl === undefined) continue;

        let publicUrl: string;
        try {
          const candidate = new URL(rawUrl);
          if (
            (candidate.protocol !== "https:" &&
              candidate.protocol !== "http:") ||
            candidate.username ||
            candidate.password
          ) {
            continue;
          }
          publicUrl = canonicalizePublicUrl(candidate.toString());
        } catch {
          continue;
        }
        if (seen.has(publicUrl)) continue;
        seen.add(publicUrl);

        const snippet = bounded(record["content"], 800);
        const publishedAt =
          bounded(record["publishedDate"], 128) ??
          bounded(record["published_at"], 128);

        results.push({
          id: idFor(publicUrl),
          url: publicUrl,
          title,
          ...(snippet === undefined ? {} : { snippet }),
          ...(publishedAt === undefined ? {} : { publishedAt }),
        });
        if (results.length >= input.limit) break;
      }
      return results;
    } finally {
      clearTimeout(timer);
    }
  }
}
