export type SourceMaterialState =
  | "metadata_only"
  | "snippet_only"
  | "body_available"
  | "body_truncated"
  | "body_incomplete";

export type InterestStatus = "active" | "paused" | "abandoned";
export type InterestDisposition = "continue" | "pause" | "fork";
export type SeedStatus = "foregrounded" | "paused" | "retired";

export interface ContentWindow {
  id: string;
  start: number;
  end: number;
  text: string;
}

interface WorldItemBase {
  sourceId: string;
  versionId: string;
  originalUrl: string;
  title: string;
  publishedAt?: string;
  snippet?: string;
}

export interface DiscoveredWorldItem extends WorldItemBase {
  state: "discovered";
  materialState: "metadata_only" | "snippet_only";
}

export interface FetchedWorldItem extends WorldItemBase {
  state: "fetched";
  materialState: "body_available" | "body_truncated" | "body_incomplete";
  finalUrl: string;
  fetchedAt: string;
  contentHash: string;
  extractorVersion: string;
  windows: readonly ContentWindow[];
}
