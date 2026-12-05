export interface MoteWorldSearchResult {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly snippet?: string;
  readonly publishedAt?: string;
}

export interface MoteWorldSearchPort {
  readonly backend: string;
  search(input: {
    readonly query: string;
    readonly limit: number;
  }): Promise<readonly MoteWorldSearchResult[]>;
}
