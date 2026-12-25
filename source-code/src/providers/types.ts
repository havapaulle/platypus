import type { GetConfig } from '../config.js';

export type BuildRequest = (
  options: Record<string, unknown>,
  getConfig: GetConfig,
  signal: AbortSignal,
) => [string, RequestInit];

export interface ProviderResponse {
  rawResponse: string;
  query: string;
}

export interface SearchProvider {
  run(
    args: string[],
    getConfig: (name: string) => string | undefined,
    signal: AbortSignal,
  ): Promise<ProviderResponse>;
  help: string;
}
