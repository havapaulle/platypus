import type {
  AnyProviderDescriptor,
  AnyWebProviderDescriptor,
  RegisteredId,
  SpecialId,
  SpecialProviderDescriptor,
  WebDescriptorById,
  WebId,
} from '../search/types.js';
import { anysearchDescriptor } from './anysearch.js';
import { braveDescriptor } from './brave.js';
import { doubaoDescriptor } from './doubao.js';
import { epochalDescriptor } from './epochal.js';
import { exaDescriptor } from './exa.js';
import { keenableDescriptor } from './keenable.js';
import { linkupDescriptor } from './linkup.js';
import { parallelDescriptor } from './parallel.js';
import { perplexityDescriptor } from './perplexity.js';
import { tavilyDescriptor } from './tavily.js';
import { tinyfishDescriptor } from './tinyfish.js';
import { youDescriptor } from './you.js';
import { zhihuDescriptor } from './zhihu.js';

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

export const SPECIAL_DESCRIPTORS = [doubaoDescriptor, zhihuDescriptor] as const;

const ALL_DESCRIPTORS_RAW: readonly AnyProviderDescriptor[] = [
  ...WEB_DESCRIPTORS,
  ...SPECIAL_DESCRIPTORS,
];

function validateRegistry(): void {
  const names = new Set<string>();
  const listOrders = new Set<number>();
  const fusionOrders = new Set<number>();
  for (const desc of ALL_DESCRIPTORS_RAW) {
    if (names.has(desc.name)) throw new Error(`重复注册渠道: ${desc.name}`);
    names.add(desc.name);
    if (listOrders.has(desc.listOrder)) throw new Error(`重复 listOrder: ${desc.listOrder}`);
    listOrders.add(desc.listOrder);
    if (!desc.requiredConfig.length) throw new Error(`渠道缺少 requiredConfig: ${desc.name}`);
    if (desc.kind === 'web') {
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
      const flags = new Set<string>();
      for (const spec of desc.options) {
        if (flags.has(spec.flag)) {
          throw new Error(`渠道 ${desc.name} 重复定义选项: ${spec.flag}`);
        }
        flags.add(spec.flag);
      }
    }
  }
}

validateRegistry();

export const WEB_PROVIDERS: readonly AnyWebProviderDescriptor[] = [...WEB_DESCRIPTORS].sort(
  (a, b) => a.fusionOrder - b.fusionOrder,
);

export const SPECIAL_PROVIDERS: readonly SpecialProviderDescriptor[] = [
  ...SPECIAL_DESCRIPTORS,
].sort((a, b) => a.listOrder - b.listOrder);

export const ALL_PROVIDERS: readonly AnyProviderDescriptor[] = [...ALL_DESCRIPTORS_RAW].sort(
  (a, b) => a.listOrder - b.listOrder,
);

export const WEB_PROVIDER_IDS: readonly WebId[] = WEB_PROVIDERS.map((d) => d.name);

export const SPECIAL_PROVIDER_IDS: readonly SpecialId[] = SPECIAL_PROVIDERS.map((d) => d.name);

export const REGISTERED_PROVIDER_IDS: readonly RegisteredId[] = ALL_PROVIDERS.map((d) => d.name);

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

export const SPECIAL_PROVIDER_MAP: ReadonlyMap<SpecialId, SpecialProviderDescriptor> = new Map(
  SPECIAL_PROVIDERS.map((d) => [d.name, d]),
);

export const DEFAULT_RRF_COEFFICIENTS: Readonly<Record<WebId, number>> = Object.fromEntries(
  WEB_PROVIDERS.map((d) => [d.name, d.web.capabilities.coefficient]),
) as Record<WebId, number>;

export function isWebProvider(name: string): name is WebId {
  return WEB_PROVIDER_MAP.has(name as WebId);
}

export function isSpecialProvider(name: string): name is SpecialId {
  return SPECIAL_PROVIDER_MAP.has(name as SpecialId);
}

export function getWebProvider<K extends WebId>(name: K): WebDescriptorById[K] {
  const desc = WEB_PROVIDER_REGISTRY[name];
  if (!desc) throw new Error(`未知网页渠道: ${name}`);
  return desc;
}

export function getSpecialProvider(name: SpecialId): SpecialProviderDescriptor {
  const desc = SPECIAL_PROVIDER_MAP.get(name);
  if (!desc) throw new Error(`未知特殊渠道: ${name}`);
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
