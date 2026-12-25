import { RESERVED_FLAGS } from '../search/flags.js';
import { validateProviderOptions } from '../search/schema.js';
import type {
  AnyWebProviderDescriptor,
  RegisteredId,
  WebDescriptorById,
  WebId,
} from '../search/types.js';
import { anysearchDescriptor } from './anysearch.js';
import { braveDescriptor } from './brave.js';
import { epochalDescriptor } from './epochal.js';
import { exaDescriptor } from './exa.js';
import { keenableDescriptor } from './keenable.js';
import { linkupDescriptor } from './linkup.js';
import { parallelDescriptor } from './parallel.js';
import { perplexityDescriptor } from './perplexity.js';
import { tavilyDescriptor } from './tavily.js';
import { tinyfishDescriptor } from './tinyfish.js';
import { youDescriptor } from './you.js';

export const WEB_DESCRIPTORS = [
  exaDescriptor,
  keenableDescriptor,
  perplexityDescriptor,
  epochalDescriptor,
  parallelDescriptor,
  braveDescriptor,
  tavilyDescriptor,
  anysearchDescriptor,
  youDescriptor,
  tinyfishDescriptor,
  linkupDescriptor,
] as const;

function validateRegistry(): void {
  const names = new Set<string>();
  const listOrders = new Set<number>();
  const fusionOrders = new Set<number>();
  for (const desc of WEB_DESCRIPTORS) {
    if (names.has(desc.name)) throw new Error(`重复注册渠道: ${desc.name}`);
    names.add(desc.name);
    if (listOrders.has(desc.listOrder)) throw new Error(`重复 listOrder: ${desc.listOrder}`);
    listOrders.add(desc.listOrder);
    if (!desc.requiredConfig.length) throw new Error(`渠道缺少 requiredConfig: ${desc.name}`);
    if (fusionOrders.has(desc.fusionOrder)) {
      throw new Error(`重复 fusionOrder: ${desc.fusionOrder}`);
    }
    fusionOrders.add(desc.fusionOrder);
    if (
      !Number.isFinite(desc.web.capabilities.coefficient) ||
      desc.web.capabilities.coefficient <= 0
    ) {
      throw new Error(`渠道 RRF 系数非法: ${desc.name}`);
    }
    validateProviderOptions(desc.name, desc.options, desc.protectedPaths, RESERVED_FLAGS);
  }
}

validateRegistry();

export const WEB_PROVIDERS: readonly AnyWebProviderDescriptor[] = [...WEB_DESCRIPTORS].sort(
  (a, b) => a.fusionOrder - b.fusionOrder,
);

export const ALL_PROVIDERS: readonly AnyWebProviderDescriptor[] = [...WEB_DESCRIPTORS].sort(
  (a, b) => a.listOrder - b.listOrder,
);

export const WEB_PROVIDER_IDS: readonly WebId[] = WEB_PROVIDERS.map((d) => d.name);

export const REGISTERED_PROVIDER_IDS: readonly RegisteredId[] = WEB_PROVIDER_IDS;

export const WEB_PROVIDER_REGISTRY: WebDescriptorById = {
  exa: exaDescriptor,
  keenable: keenableDescriptor,
  perplexity: perplexityDescriptor,
  epochal: epochalDescriptor,
  parallel: parallelDescriptor,
  brave: braveDescriptor,
  tavily: tavilyDescriptor,
  anysearch: anysearchDescriptor,
  you: youDescriptor,
  tinyfish: tinyfishDescriptor,
  linkup: linkupDescriptor,
};

export const WEB_PROVIDER_MAP: ReadonlyMap<WebId, AnyWebProviderDescriptor> = new Map(
  WEB_PROVIDERS.map((d) => [d.name, d]),
);

export const DEFAULT_RRF_COEFFICIENTS: Readonly<Record<WebId, number>> = Object.fromEntries(
  WEB_PROVIDERS.map((d) => [d.name, d.web.capabilities.coefficient]),
) as Record<WebId, number>;

export function isWebProvider(name: string): name is WebId {
  return WEB_PROVIDER_MAP.has(name as WebId);
}

export function getWebProvider<K extends WebId>(name: K): WebDescriptorById[K] {
  const desc = WEB_PROVIDER_REGISTRY[name];
  if (!desc) throw new Error(`未知网页渠道: ${name}`);
  return desc;
}

export function collectConfiguredSecrets(
  getConfig: (name: string) => string | undefined,
): string[] {
  const secrets = new Set<string>();
  const addSecret = (raw: string | undefined): void => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (trimmed) {
      secrets.add(trimmed);
      if (raw !== trimmed) secrets.add(raw);
    }
  };
  addSecret(getConfig('PLATYPUS_AI_API_KEY'));
  for (const desc of ALL_PROVIDERS) {
    for (const envName of desc.requiredConfig) {
      addSecret(getConfig(envName));
    }
  }
  return Array.from(secrets);
}
