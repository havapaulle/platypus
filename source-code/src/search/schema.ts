import { CLI_COMMAND } from '../command.js';
import { validDay } from './date.js';
import {
  type AnyWebProviderDescriptor,
  type CliArgument,
  type Json,
  type JsonObject,
  type OptionSpec,
  PreflightError,
  type ProviderExtra,
} from './types.js';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

function validatePathSegments(path: string, provider: string): readonly string[] {
  const segments = path.split('.');
  if (!segments.length || segments.some((s) => !s || FORBIDDEN_SEGMENTS.has(s))) {
    throw new PreflightError(`非法专属参数路径: --${provider}.${path}`);
  }
  return segments;
}

function decodeScalar(spec: OptionSpec, raw: string | undefined, fullFlag: string): Json {
  if (raw === undefined) {
    if (spec.kind === 'bool' && spec.switch) return true;
    throw new PreflightError(`缺少参数值: ${fullFlag}`);
  }
  switch (spec.kind) {
    case 'text': {
      if (!raw.trim()) throw new PreflightError(`${fullFlag} 必须为非空文本`);
      if (spec.maxLength !== undefined && Array.from(raw).length > spec.maxLength) {
        throw new PreflightError(`${fullFlag} 长度不能超过 ${spec.maxLength} 字符`);
      }
      if (spec.pattern && !spec.pattern.test(raw)) {
        throw new PreflightError(
          spec.patternHint ? `${fullFlag} ${spec.patternHint}` : `${fullFlag} 格式无效`,
        );
      }
      return raw;
    }
    case 'int': {
      if (!/^-?\d+$/u.test(raw)) throw new PreflightError(`${fullFlag} 必须为整数`);
      const value = Number(raw);
      if (!Number.isSafeInteger(value)) throw new PreflightError(`${fullFlag} 超出安全整数范围`);
      if (spec.min !== undefined && value < spec.min) {
        throw new PreflightError(`${fullFlag} 不能小于 ${spec.min}`);
      }
      if (spec.max !== undefined && value > spec.max) {
        throw new PreflightError(`${fullFlag} 不能大于 ${spec.max}`);
      }
      return value;
    }
    case 'number': {
      if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(raw)) {
        throw new PreflightError(`${fullFlag} 必须为有限数字`);
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new PreflightError(`${fullFlag} 必须为有限数字`);
      if (spec.min !== undefined && value < spec.min) {
        throw new PreflightError(`${fullFlag} 不能小于 ${spec.min}`);
      }
      if (spec.max !== undefined && value > spec.max) {
        throw new PreflightError(`${fullFlag} 不能大于 ${spec.max}`);
      }
      return value;
    }
    case 'bool': {
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      throw new PreflightError(`${fullFlag} 必须为 true 或 false`);
    }
    case 'enum': {
      if (!spec.choices?.includes(raw)) {
        throw new PreflightError(`${fullFlag} 必须为: ${spec.choices?.join(', ') ?? ''}`);
      }
      return raw;
    }
    case 'day': {
      if (!validDay(raw)) {
        throw new PreflightError(`${fullFlag} 必须为有效日期 YYYY-MM-DD`);
      }
      return raw;
    }
  }
}

export function decodeScopedArgs<
  Name extends string,
  E extends ProviderExtra<Name, JsonObject> = ProviderExtra<Name, JsonObject>,
>(
  provider: Name,
  specs: readonly OptionSpec[],
  protectedPaths: readonly string[],
  tokens: readonly CliArgument[],
  scope: 'single' | 'named' | 'all',
): E {
  if (!tokens.length) return {} as E;
  if (scope === 'all') {
    throw new PreflightError(
      `--provider all 不允许渠道专属参数: --${provider}.${tokens[0]?.path ?? ''}`,
    );
  }
  const specMap = new Map<string, OptionSpec>(specs.map((spec) => [spec.flag, spec]));
  const protectedSet = new Set(protectedPaths);
  const values = new Map<string, Json[]>();

  for (const token of tokens) {
    validatePathSegments(token.path, provider);
    const fullFlag = `--${provider}.${token.path}`;
    if (
      protectedSet.has(token.path) ||
      protectedPaths.some((p) => token.path.startsWith(`${p}.`) || p.startsWith(`${token.path}.`))
    ) {
      throw new PreflightError(`${fullFlag} 由公共交集参数管理，禁止通过专属参数覆盖`);
    }
    const spec = specMap.get(token.path);
    if (!spec) {
      throw new PreflightError(
        `未知专属参数: ${fullFlag}（可用 --provider ${provider} --help 查看）`,
      );
    }
    if (!spec.scopes.includes(scope)) {
      throw new PreflightError(
        `${fullFlag} 仅允许在单一渠道模式 (--provider ${provider}) 使用，多渠道模式不支持`,
      );
    }
    const decoded = decodeScalar(spec, token.raw, fullFlag);
    const list = values.get(spec.flag);
    if (list) {
      if (!spec.many) {
        throw new PreflightError(`重复专属参数: ${fullFlag}`);
      }
      list.push(decoded);
      if (spec.maxItems !== undefined && list.length > spec.maxItems) {
        throw new PreflightError(`${fullFlag} 最多允许 ${spec.maxItems} 项`);
      }
    } else {
      values.set(spec.flag, [decoded]);
    }
  }

  // 检查父子路径冲突与互斥组
  const presentFlags = new Set(values.keys());
  for (const flag of presentFlags) {
    const spec = specMap.get(flag);
    if (spec?.excludes) {
      for (const excluded of spec.excludes) {
        if (presentFlags.has(excluded)) {
          throw new PreflightError(`--${provider}.${flag} 与 --${provider}.${excluded} 互斥`);
        }
      }
    }
    for (const other of presentFlags) {
      if (other !== flag && other.startsWith(`${flag}.`)) {
        throw new PreflightError(`--${provider}.${flag} 与 --${provider}.${other} 不能同时传入`);
      }
    }
  }

  const result: Record<string, Json> = {};
  for (const [flag, list] of values.entries()) {
    const spec = specMap.get(flag);
    if (!spec) continue;
    result[flag] = spec.many ? list : (list[0] as Json);
  }
  return result as E;
}

function deepCloneJson(value: Json): Json {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(deepCloneJson);
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) out[k] = deepCloneJson(v);
  }
  return out;
}

function setLeafPath(target: Record<string, Json>, path: readonly string[], value: Json): void {
  let current: Record<string, Json> = target;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i] as string;
    const next = current[seg];
    if (next === undefined) {
      const created: Record<string, Json> = {};
      current[seg] = created;
      current = created;
    } else if (next !== null && typeof next === 'object' && !Array.isArray(next)) {
      current = next as Record<string, Json>;
    } else {
      const created: Record<string, Json> = {};
      current[seg] = created;
      current = created;
    }
  }
  const leaf = path[path.length - 1] as string;
  current[leaf] = deepCloneJson(value);
}

function hasPath(obj: Record<string, Json>, path: readonly string[]): boolean {
  let current: Json = obj;
  for (const seg of path) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return false;
    if (!Object.hasOwn(current, seg)) return false;
    current = (current as Record<string, Json>)[seg] as Json;
  }
  return true;
}

function isProtectedPath(pathStr: string, generatedPaths: readonly string[]): boolean {
  return generatedPaths.some(
    (p) => pathStr === p || pathStr.startsWith(`${p}.`) || p.startsWith(`${pathStr}.`),
  );
}

function collectLeafPaths(obj: Record<string, Json>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectLeafPaths(v as Record<string, Json>, next));
    } else {
      out.push(next);
    }
  }
  return out;
}

export function mergeProviderParams<Name extends string>(
  provider: Name,
  specs: readonly OptionSpec[],
  defaults: JsonObject,
  generated: JsonObject,
  extra: ProviderExtra<NoInfer<Name>, JsonObject>,
): JsonObject {
  const merged = deepCloneJson(defaults) as Record<string, Json>;
  // 将公共生成的字段合并入默认对象（叶子级合并，保证嵌套对象如 advanced_settings 完整）
  for (const [k, v] of Object.entries(generated)) {
    if (v === undefined) continue;
    if (
      v !== null &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      merged[k] !== null &&
      typeof merged[k] === 'object' &&
      !Array.isArray(merged[k])
    ) {
      merged[k] = { ...(merged[k] as Record<string, Json>), ...(v as Record<string, Json>) };
    } else {
      merged[k] = deepCloneJson(v);
    }
  }

  const generatedPaths = collectLeafPaths(generated as Record<string, Json>);
  const specMap = new Map<string, OptionSpec>(specs.map((s) => [s.flag, s]));

  for (const [flag, value] of Object.entries(extra)) {
    if (value === undefined) continue;
    const spec = specMap.get(flag);
    if (!spec) continue;
    const dotPath = spec.path.join('.');
    if (isProtectedPath(dotPath, generatedPaths)) {
      throw new PreflightError(
        `--${provider}.${flag} 与公共交集生成的上游参数冲突，请只使用交集参数`,
      );
    }
    if (spec.excludes) {
      for (const excluded of spec.excludes) {
        const excludedSpec = specMap.get(excluded);
        const targetPath = excludedSpec ? excludedSpec.path : excluded.split('.');
        if (hasPath(merged, targetPath)) {
          // 仅撤销默认值中的互斥项；如果是公共生成则前面已拦截
          let parent: Record<string, Json> = merged;
          for (let i = 0; i < targetPath.length - 1; i++) {
            parent = parent[targetPath[i] as string] as Record<string, Json>;
          }
          delete parent[targetPath[targetPath.length - 1] as string];
        }
      }
    }
    setLeafPath(merged, spec.path, value);
  }
  return merged;
}

export function formatProviderHelp(descriptor: AnyWebProviderDescriptor): string {
  const lines: string[] = [
    `渠道: ${descriptor.name} (${descriptor.summary})`,
    `用法: ${CLI_COMMAND} --provider ${descriptor.name} --search <关键词> [--limit 5] [公共交集选项] [--${descriptor.name}.<字段> <值>]`,
    `环境变量: ${descriptor.requiredConfig.join(', ')}`,
    `默认 RRF 系数: ${descriptor.web.capabilities.coefficient} | 传输: ${descriptor.web.capabilities.transport}`,
    '',
    '专属选项（自动从 schema 生成）:',
  ];
  if (!descriptor.options.length) {
    lines.push('  (无专属选项)');
  } else {
    for (const spec of descriptor.options) {
      const scopeTag = spec.scopes.includes('named') ? '[单家/多渠道]' : '[仅单家]';
      const typeTag = spec.many ? `${spec.kind}[] (重复传参)` : spec.kind;
      const choiceTag = spec.choices ? ` (${spec.choices.join('|')})` : '';
      const defTag = spec.defaultHint ? ` 默认:${spec.defaultHint}` : '';
      lines.push(
        `  --${descriptor.name}.${spec.flag} <${typeTag}${choiceTag}> ${scopeTag}${defTag} — ${spec.help}`,
      );
    }
  }
  return lines.join('\n');
}
