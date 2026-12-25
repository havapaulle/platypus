import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decodeHTMLAttribute } from 'entities';
import { marked } from 'marked';
import {
  extractLinks,
  findNewlyAddedLink,
  normalizeLinkTarget,
  parseSrcsetUrls,
} from '../ai/links.js';
import type { GetConfig } from '../config.js';
import {
  ALL_PROVIDERS,
  DEFAULT_RRF_COEFFICIENTS,
  REGISTERED_PROVIDER_IDS,
  WEB_PROVIDER_IDS,
  getWebProvider,
} from '../providers/registry.js';
import { prepareBatch } from './executor.js';
import { canonicalUrl } from './filter.js';
import { parseSearchRequest } from './options.js';
import { applyPatch, parsePatchText } from './patch.js';
import { searchService } from './run.js';
import { formatProviderHelp, mergeProviderParams } from './schema.js';
import { PreflightError, ResponseError, type UnifiedResponseDTO, type WebId } from './types.js';

function configFrom(values: Record<string, string | undefined>): GetConfig {
  return (name) => values[name];
}

function allKeysConfig(extra: Record<string, string | undefined> = {}): GetConfig {
  const keys: Record<string, string | undefined> = {};
  for (const id of WEB_PROVIDER_IDS) {
    keys[`PLATYPUS_${id.toUpperCase()}_API_KEY`] = `test-key-${id}`;
  }
  return configFrom({ ...keys, ...extra });
}

function makeRequest(
  args: string[],
  config: GetConfig = allKeysConfig(),
  extra?: {
    today?: string;
    aiEnabled?: boolean;
    aiPrompt?: string;
    aiTimeoutRaw?: string;
    timeoutMs?: number;
  },
) {
  return parseSearchRequest(args, config, {
    providerTimeoutMs: extra?.timeoutMs ?? 5000,
    ai: {
      enabled: extra?.aiEnabled ?? false,
      prompt: extra?.aiPrompt,
      timeoutRaw: extra?.aiTimeoutRaw,
    },
    today: extra?.today ?? '2026-12-25',
  });
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('registry exposes 11 web providers only, excludes ollama, jina, zhihu and doubao', () => {
  assert.deepEqual(WEB_PROVIDER_IDS, [
    'exa',
    'keenable',
    'perplexity',
    'epochal',
    'parallel',
    'brave',
    'tavily',
    'anysearch',
    'you',
    'tinyfish',
    'linkup',
  ]);
  assert.equal(ALL_PROVIDERS.length, 11);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('ollama' as never), false);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('jina' as never), false);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('zhihu' as never), false);
  assert.equal(REGISTERED_PROVIDER_IDS.includes('doubao' as never), false);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.exa, 1.5);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.you, 0.8);
  assert.equal(DEFAULT_RRF_COEFFICIENTS.linkup, 0.5);

  const exaHelp = formatProviderHelp(getWebProvider('exa'));
  assert.match(exaHelp, /--contents\.text/u);
  assert.match(exaHelp, /PLATYPUS_EXA_API_KEY/u);
  assert.match(exaHelp, /受保护路径/u);
  assert.match(exaHelp, /numResults/u);

  const braveHelp = formatProviderHelp(getWebProvider('brave'));
  assert.match(braveHelp, /--offset/u);
  assert.match(braveHelp, /范围:0\.\.9/u);
  assert.match(braveHelp, /freshness/u);

  const epochalHelp = formatProviderHelp(getWebProvider('epochal'));
  assert.match(epochalHelp, /最多 8 项/u);
  assert.match(epochalHelp, /最多 7 项/u);

  const keenableHelp = formatProviderHelp(getWebProvider('keenable'));
  assert.match(keenableHelp, /≤128字符/u);
  assert.match(keenableHelp, /moderate\/strict 不能与 --disable_cards true 同用/u);
});

test('D1: --provider is mandatory; PLATYPUS_PRIORITY is ignored; RRF coefficients validated only in fusion', () => {
  assert.throws(() => makeRequest(['--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', '', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'exa,exa', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'all,exa', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'ollama', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'jina', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'zhihu', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'doubao', '--search', 'node']), PreflightError);

  // Malformed PLATYPUS_PRIORITY must be completely ignored
  const badPriorityCfg = allKeysConfig({ PLATYPUS_PRIORITY: 'not-valid-json{{{' });
  const singleReq = makeRequest(['--provider', 'exa', '--search', 'node'], badPriorityCfg);
  assert.equal(singleReq.selection.mode, 'single');
  assert.deepEqual(singleReq.selection.names, ['exa']);

  // Blank RRF coefficients use defaults
  const blankRrf = makeRequest(
    ['--provider', 'all', '--search', 'node'],
    allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS: '   ' }),
  );
  assert.equal(blankRrf.selection.mode, 'fusion');
  if (blankRrf.selection.mode === 'fusion') {
    assert.equal(blankRrf.selection.coefficients.get('exa'), 1.5);
  }

  // Partial override works
  const overrideRrf = makeRequest(
    ['--provider', 'exa,tavily', '--search', 'node'],
    allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS: '{"exa":2.5}' }),
  );
  if (overrideRrf.selection.mode === 'fusion') {
    assert.equal(overrideRrf.selection.coefficients.get('exa'), 2.5);
    assert.equal(overrideRrf.selection.coefficients.get('tavily'), 1.0);
  }

  // Invalid RRF coefficients rejected in fusion, ignored in single
  const badRrfCfg = allKeysConfig({ PLATYPUS_RRF_COEFFICIENTS: '{"exa":-1}' });
  assert.throws(
    () => makeRequest(['--provider', 'all', '--search', 'node'], badRrfCfg),
    PreflightError,
  );
  assert.doesNotThrow(() => makeRequest(['--provider', 'exa', '--search', 'node'], badRrfCfg));
});

test('D2: closed intervals for --after, --before, and --between across all 11 providers', () => {
  // Mixing --between with --after/--before is rejected
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'test',
        '--between',
        '2024-02-29,2024-02-29',
        '--after',
        '2024-02-29',
      ]),
    PreflightError,
  );
  // Inverted range rejected
  assert.throws(
    () =>
      makeRequest(['--provider', 'exa', '--search', 'test', '--between', '2024-03-02,2024-03-01']),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'test',
        '--after',
        '2024-03-02',
        '--before',
        '2024-03-01',
      ]),
    PreflightError,
  );

  // Same-day leap year closed interval: --after 2024-02-29 --before 2024-02-29 === --between 2024-02-29,2024-02-29
  const reqBetween = makeRequest([
    '--provider',
    'all',
    '--search',
    'leap',
    '--between',
    '2024-02-29,2024-02-29',
  ]);
  const reqBounds = makeRequest([
    '--provider',
    'all',
    '--search',
    'leap',
    '--after',
    '2024-02-29',
    '--before',
    '2024-02-29',
  ]);
  assert.equal(reqBetween.common.dates.lower, '2024-02-29');
  assert.equal(reqBetween.common.dates.upper, '2024-02-29');
  assert.equal(reqBounds.common.dates.lower, '2024-02-29');
  assert.equal(reqBounds.common.dates.upper, '2024-02-29');

  const planFor = <K extends WebId>(id: K, req = reqBetween) => {
    const desc = getWebProvider(id);
    const extra = desc.web.decode([]);
    const res = desc.web.plan(req.common, extra as never, 1);
    assert.equal(res.ready, true);
    return res.plan;
  };

  assert.equal(planFor('exa').params.startPublishedDate, '2024-02-29T00:00:00.000Z');
  assert.equal(planFor('exa').params.endPublishedDate, '2024-02-29T23:59:59.999Z');
  assert.equal(planFor('keenable').params.published_after, '2024-02-29');
  assert.equal(planFor('keenable').params.published_before, '2024-02-29');
  assert.equal(planFor('perplexity').params.search_after_date_filter, '02/29/2024');
  assert.equal(planFor('perplexity').params.search_before_date_filter, '03/01/2024');
  assert.equal(planFor('epochal').params.published_after, '2024-02-29T00:00:00Z');
  assert.equal(planFor('epochal').params.published_before, '2024-02-29T23:59:59Z');
  assert.equal(planFor('brave').params.freshness, '2024-02-29to2024-02-29');
  assert.equal(planFor('tavily').params.start_date, '2024-02-28');
  assert.equal(planFor('tavily').params.end_date, '2024-03-01');
  assert.equal(planFor('tavily').params.filter_by_published_date, true);
  assert.equal(planFor('tinyfish').params.after_date, '2024-02-29');
  assert.equal(planFor('tinyfish').params.before_date, '2024-02-29');
  assert.equal(planFor('you').params.freshness, '2024-02-29to2024-02-29');
  assert.equal(planFor('you').dateCheck, 'none');
  assert.equal(planFor('anysearch').dateCheck, 'utcDay');
  assert.equal(planFor('parallel').dateCheck, 'calendarDay');
  assert.deepEqual(
    (planFor('parallel').params.advanced_settings as Record<string, unknown>).source_policy,
    { after_date: '2024-02-29' },
  );
  assert.equal(planFor('linkup').params.fromDate, undefined);
  assert.equal(planFor('linkup').params.toDate, '2024-02-29');
  assert.equal(planFor('linkup').dateCheck, 'exactDay');

  // Extreme date 9999-12-31 cannot shift +1 for Perplexity/Tavily
  const extremeReq = makeRequest([
    '--provider',
    'perplexity,tavily,exa',
    '--search',
    'extreme',
    '--between',
    '9999-12-31,9999-12-31',
  ]);
  const entries = prepareBatch(extremeReq, allKeysConfig());
  const byId = new Map(entries.map((e) => [e.provider, e]));
  const pplxEntry = byId.get('perplexity');
  assert.equal(pplxEntry?.kind, 'skipped');
  assert.equal(byId.get('tavily')?.kind, 'skipped');
  assert.equal(byId.get('exa')?.kind, 'ready');
  if (pplxEntry?.kind === 'skipped' && pplxEntry.outcome.status === 'skipped') {
    assert.equal(pplxEntry.outcome.skip.reason, 'date_range_unrepresentable');
  }
});

test('D4: single-provider short flags preserve types, merge nested leaves, reject protected/multi-provider extras', () => {
  // Epochal: pure numeric query stays string, repeated arrays preserve order
  const epochalReq = makeRequest([
    '--provider',
    'epochal',
    '--search',
    '123',
    '--limit',
    '3',
    '--languages',
    'zh',
    '--languages',
    'en',
    '--categories',
    'news',
  ]);
  const epochalDesc = getWebProvider('epochal');
  const epochalExtra = epochalDesc.web.decode(epochalReq.extension ?? []);
  const epochalPlan = epochalDesc.web.plan(epochalReq.common, epochalExtra, 1);
  assert.equal(epochalPlan.ready, true);
  assert.deepEqual(epochalPlan.plan.params, {
    query: '123',
    num_results: 3,
    languages: ['zh', 'en'],
    categories: ['news'],
    include_text: false,
    max_snippet_characters: 1000,
  });

  // Exa: nested leaf merge via short names
  const exaReq = makeRequest([
    '--provider',
    'exa',
    '--search',
    'web',
    '--contents.highlights',
    'false',
    '--contents.text',
    'true',
    '--type',
    'neural',
  ]);
  const exaDesc = getWebProvider('exa');
  const exaExtra = exaDesc.web.decode(exaReq.extension ?? []);
  const exaPlan = exaDesc.web.plan(exaReq.common, exaExtra, 1);
  assert.equal(exaPlan.ready, true);
  assert.deepEqual(exaPlan.plan.params, {
    query: 'web',
    numResults: 5,
    type: 'neural',
    contents: { highlights: false, text: true },
  });

  // Protected path rejected even if --limit not explicitly passed
  const protectedReq = makeRequest(['--provider', 'exa', '--search', 'web', '--numResults', '10']);
  assert.throws(() => prepareBatch(protectedReq, allKeysConfig()), PreflightError);

  // Old provider-prefixed flags are no longer accepted
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'policy', '--exa.type', 'neural']),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Epochal categories maxItems=7: 7 passes, 8 rejected
  const sevenCategories = [
    '--categories',
    'news',
    '--categories',
    'finance',
    '--categories',
    'legal',
    '--categories',
    'publications',
    '--categories',
    'companies',
    '--categories',
    'people',
    '--categories',
    'maps',
  ];
  assert.doesNotThrow(() =>
    prepareBatch(
      makeRequest(['--provider', 'epochal', '--search', 'policy', ...sevenCategories]),
      allKeysConfig(),
    ),
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'epochal',
          '--search',
          'policy',
          ...sevenCategories,
          '--categories',
          'news',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Exhaustive regression across ALL 57 registered (provider, flag) options (strict superset of
  // the legacy 24 named-allowed options, including AnySearch language, Brave country/safesearch,
  // Keenable disable_cards, Perplexity country, Tavily country, TinyFish language & separate location).
  // Each case verifies: (1) single-provider valid planning passes, (2) comma fusion rejects, (3) all rejects.
  const allProviderOptionCases: readonly {
    readonly owner: WebId;
    readonly peer: WebId;
    readonly flag: string;
    readonly value: string;
    readonly extraSingleArgs?: readonly string[];
  }[] = [
    // anysearch (4)
    { owner: 'anysearch', peer: 'linkup', flag: 'zone', value: 'intl' },
    { owner: 'anysearch', peer: 'linkup', flag: 'language', value: 'zh-CN' },
    { owner: 'anysearch', peer: 'linkup', flag: 'format', value: 'markdown' },
    { owner: 'anysearch', peer: 'linkup', flag: 'tag', value: 'tech.ai' },
    // brave (6)
    { owner: 'brave', peer: 'tavily', flag: 'country', value: 'US' },
    { owner: 'brave', peer: 'tavily', flag: 'search_lang', value: 'en' },
    { owner: 'brave', peer: 'tavily', flag: 'ui_lang', value: 'en' },
    { owner: 'brave', peer: 'tavily', flag: 'safesearch', value: 'moderate' },
    { owner: 'brave', peer: 'tavily', flag: 'result_filter', value: 'news' },
    { owner: 'brave', peer: 'tavily', flag: 'offset', value: '1' },
    // epochal (4)
    { owner: 'epochal', peer: 'tinyfish', flag: 'languages', value: 'zh' },
    { owner: 'epochal', peer: 'tinyfish', flag: 'location', value: 'CN' },
    { owner: 'epochal', peer: 'tinyfish', flag: 'categories', value: 'news' },
    { owner: 'epochal', peer: 'tinyfish', flag: 'include_text', value: 'true' },
    // exa (8)
    { owner: 'exa', peer: 'you', flag: 'type', value: 'neural' },
    { owner: 'exa', peer: 'you', flag: 'category', value: 'news' },
    { owner: 'exa', peer: 'you', flag: 'userLocation', value: 'US' },
    { owner: 'exa', peer: 'you', flag: 'contents.highlights', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'contents.text', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'contents.summary', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'useAutoprompt', value: 'true' },
    { owner: 'exa', peer: 'you', flag: 'livecrawl', value: 'auto' },
    // keenable (8)
    { owner: 'keenable', peer: 'perplexity', flag: 'mode', value: 'pro' },
    { owner: 'keenable', peer: 'perplexity', flag: 'safety_mode', value: 'moderate' },
    { owner: 'keenable', peer: 'perplexity', flag: 'disable_cards', value: 'true' },
    { owner: 'keenable', peer: 'perplexity', flag: 'acquired_after', value: '2026-01-01' },
    { owner: 'keenable', peer: 'perplexity', flag: 'acquired_before', value: '2026-12-25' },
    { owner: 'keenable', peer: 'perplexity', flag: 'query_time', value: '1700000000' },
    { owner: 'keenable', peer: 'perplexity', flag: 'session_id', value: 'sess-01' },
    { owner: 'keenable', peer: 'perplexity', flag: 'objective', value: 'find official docs' },
    // linkup (2)
    { owner: 'linkup', peer: 'anysearch', flag: 'depth', value: 'standard' },
    { owner: 'linkup', peer: 'anysearch', flag: 'includeImages', value: 'false' },
    // parallel (3)
    { owner: 'parallel', peer: 'exa', flag: 'mode', value: 'fast' },
    { owner: 'parallel', peer: 'exa', flag: 'objective', value: 'docs' },
    { owner: 'parallel', peer: 'exa', flag: 'max_chars_total', value: '2000' },
    // perplexity (6)
    { owner: 'perplexity', peer: 'keenable', flag: 'search_type', value: 'web' },
    { owner: 'perplexity', peer: 'keenable', flag: 'country', value: 'US' },
    { owner: 'perplexity', peer: 'keenable', flag: 'search_language_filter', value: 'en' },
    { owner: 'perplexity', peer: 'keenable', flag: 'search_recency_filter', value: 'week' },
    {
      owner: 'perplexity',
      peer: 'keenable',
      flag: 'last_updated_after_filter',
      value: '01/15/2026',
    },
    {
      owner: 'perplexity',
      peer: 'keenable',
      flag: 'last_updated_before_filter',
      value: '12/25/2026',
    },
    // tavily (6)
    { owner: 'tavily', peer: 'brave', flag: 'search_depth', value: 'basic' },
    { owner: 'tavily', peer: 'brave', flag: 'topic', value: 'news' },
    {
      owner: 'tavily',
      peer: 'brave',
      flag: 'days',
      value: '3',
      extraSingleArgs: ['--topic', 'news'],
    },
    { owner: 'tavily', peer: 'brave', flag: 'time_range', value: 'week' },
    { owner: 'tavily', peer: 'brave', flag: 'country', value: 'united states' },
    { owner: 'tavily', peer: 'brave', flag: 'include_raw_content', value: 'true' },
    // tinyfish (6)
    { owner: 'tinyfish', peer: 'epochal', flag: 'language', value: 'zh' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'location', value: 'CN' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'page', value: '1' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'domain_type', value: 'news' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'recency_minutes', value: '60' },
    { owner: 'tinyfish', peer: 'epochal', flag: 'purpose', value: 'research' },
    // you (4)
    { owner: 'you', peer: 'exa', flag: 'country', value: 'CN' },
    { owner: 'you', peer: 'exa', flag: 'language', value: 'ZH-HANS' },
    { owner: 'you', peer: 'exa', flag: 'safesearch', value: 'moderate' },
    { owner: 'you', peer: 'exa', flag: 'extraction.extraction_mode', value: 'highlights' },
  ];

  const registeredPairs = new Set<string>();
  for (const id of WEB_PROVIDER_IDS) {
    for (const spec of getWebProvider(id).options) {
      registeredPairs.add(`${id}:${spec.flag}`);
    }
  }
  const testedPairs = new Set(allProviderOptionCases.map((c) => `${c.owner}:${c.flag}`));
  assert.equal(allProviderOptionCases.length, 57);
  assert.deepEqual(testedPairs, registeredPairs);

  for (const item of allProviderOptionCases) {
    const flagArgs = [`--${item.flag}`, item.value];
    // 1. Single-provider accepts the valid option and produces a ready plan
    const singleReq = makeRequest([
      '--provider',
      item.owner,
      '--search',
      'policy',
      ...(item.extraSingleArgs ?? []),
      ...flagArgs,
    ]);
    const singleEntries = prepareBatch(singleReq, allKeysConfig());
    assert.equal(singleEntries.length, 1);
    assert.equal(singleEntries[0]?.kind, 'ready');

    // 2. Comma multi-provider rejects it before any provider execution
    assert.throws(
      () =>
        makeRequest([
          '--provider',
          `${item.owner},${item.peer}`,
          '--search',
          'policy',
          ...flagArgs,
        ]),
      PreflightError,
    );

    // 3. Full fusion (all) rejects it
    assert.throws(
      () => makeRequest(['--provider', 'all', '--search', 'policy', ...flagArgs]),
      PreflightError,
    );
  }

  // --provider must not name removed special channels
  assert.throws(() => makeRequest(['--provider', 'zhihu', '--search', 'node']), PreflightError);
  assert.throws(() => makeRequest(['--provider', 'doubao', '--search', 'node']), PreflightError);

  // Bare unknown flags and protected paths rejected at decode time
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'policy', '--numResults', '5']),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'policy', '--notAField', '5']),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Order independence: dedicated flags before --provider produce identical payload
  const reorderedReq = makeRequest([
    '--type',
    'neural',
    '--contents.text',
    'true',
    '--contents.highlights',
    'false',
    '--provider',
    'exa',
    '--search',
    'web',
  ]);
  const reorderedExtra = exaDesc.web.decode(reorderedReq.extension ?? []);
  const reorderedPlan = exaDesc.web.plan(reorderedReq.common, reorderedExtra, 1);
  assert.equal(reorderedPlan.ready, true);
  assert.deepEqual(reorderedPlan.plan.params, exaPlan.plan.params);

  // Value starting with -- works with = syntax
  const dashValReq = makeRequest(['--provider', 'exa', '--search=--flag-like']);
  assert.equal(dashValReq.common.query, '--flag-like');

  // Named multi-provider does not downgrade to single even if only one provider is configured
  const onlyExaCfg = configFrom({ PLATYPUS_EXA_API_KEY: 'key-exa' });
  assert.throws(
    () =>
      makeRequest(['--provider', 'exa,you', '--search', 'policy', '--type', 'neural'], onlyExaCfg),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest(
        ['--provider', 'exa,you', '--search', 'policy', '--you.country', 'CN'],
        onlyExaCfg,
      ),
    PreflightError,
  );

  // Invalid path segment error uses short flag without legacy provider prefix
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'exa', '--search', 'web', '--.bad', '1']),
        allKeysConfig(),
      ),
    (err: unknown) => {
      assert.ok(err instanceof PreflightError);
      assert.equal(err.message.includes('--exa.'), false);
      return true;
    },
  );
});

test('patch: single-provider --extra-json is protected, bounded, and rejects escape attempts', () => {
  const exaDesc = getWebProvider('exa');
  const patch = parsePatchText('{"livecrawl":"always"}');
  assert.deepEqual({ ...patch }, { livecrawl: 'always' });
  const exaBaseExtra = exaDesc.web.decode([]);
  const patched = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web']).common,
    exaBaseExtra,
    1,
    {
      patch,
      protectedPaths: exaDesc.protectedPaths,
      scalarOnly: false,
    },
  );
  assert.equal(patched.ready, true);
  assert.equal(patched.plan.params.livecrawl, 'always');
  // Defaults sibling leaves preserved when a nested object is patched
  const contentsPatch = parsePatchText('{"contents":{"summary":true}}');
  const exaPatched = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web']).common,
    exaBaseExtra,
    1,
    { patch: contentsPatch, protectedPaths: exaDesc.protectedPaths, scalarOnly: false },
  );
  assert.equal(exaPatched.ready, true);
  assert.deepEqual(exaPatched.plan.params.contents, { highlights: true, summary: true });

  // Protected and generated paths are rejected
  assert.throws(
    () =>
      exaDesc.web.plan(
        makeRequest(['--provider', 'exa', '--search', 'web']).common,
        exaBaseExtra,
        1,
        {
          patch: parsePatchText('{"query":"other"}'),
          protectedPaths: exaDesc.protectedPaths,
          scalarOnly: false,
        },
      ),
    PreflightError,
  );

  // Transport/auth fields are rejected
  assert.throws(() => parsePatchText('{"Authorization":"Bearer x"}'), PreflightError);
  assert.throws(() => parsePatchText('{"base_url":"https://evil.test"}'), PreflightError);
  assert.throws(() => parsePatchText('{"api_key":"x"}'), PreflightError);
  // Duplicate members, trailing content, arrays, and __proto__ are rejected
  assert.throws(() => parsePatchText('{"a":1,"a":2}'), PreflightError);
  assert.throws(() => parsePatchText('{"a":1} {}'), PreflightError);
  assert.throws(() => parsePatchText('[1,2]'), PreflightError);
  assert.throws(() => parsePatchText('{"__proto__":{"x":1}}'), PreflightError);

  // Patch is single-mode only and mutually exclusive with dedicated params
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa,tavily',
        '--search',
        'web',
        '--extra-json',
        '{"livecrawl":"always"}',
      ]),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'web',
        '--type',
        'neural',
        '--extra-json',
        '{"livecrawl":"always"}',
      ]),
    PreflightError,
  );

  // GET providers only accept top-level scalars
  const braveDesc = getWebProvider('brave');
  const braveBaseExtra = braveDesc.web.decode([]);
  assert.throws(
    () =>
      braveDesc.web.plan(
        makeRequest(['--provider', 'brave', '--search', 'web']).common,
        braveBaseExtra,
        1,
        {
          patch: parsePatchText('{"extra":{"nested":true}}'),
          protectedPaths: braveDesc.protectedPaths,
          scalarOnly: true,
        },
      ),
    PreflightError,
  );
  const braveOk = braveDesc.web.plan(
    makeRequest(['--provider', 'brave', '--search', 'web']).common,
    braveBaseExtra,
    1,
    {
      patch: parsePatchText('{"safesearch":"strict","result_filter":"news"}'),
      protectedPaths: braveDesc.protectedPaths,
      scalarOnly: true,
    },
  );
  assert.equal(braveOk.ready, true);
  assert.equal(braveOk.plan.params.safesearch, 'strict');
  assert.equal(braveOk.plan.responseKind, 'news');

  // Brave rejects unparseable result_filter values via patch
  assert.throws(
    () =>
      braveDesc.web.plan(
        makeRequest(['--provider', 'brave', '--search', 'web']).common,
        braveBaseExtra,
        1,
        {
          patch: parsePatchText('{"result_filter":"videos"}'),
          protectedPaths: braveDesc.protectedPaths,
          scalarOnly: true,
        },
      ),
    PreflightError,
  );

  // GET rejects null and array values
  for (const badGet of ['{"extra":null}', '{"extra":[1,2]}']) {
    assert.throws(
      () =>
        braveDesc.web.plan(
          makeRequest(['--provider', 'brave', '--search', 'web']).common,
          braveBaseExtra,
          1,
          {
            patch: parsePatchText(badGet),
            protectedPaths: braveDesc.protectedPaths,
            scalarOnly: true,
          },
        ),
      PreflightError,
    );
  }

  // Unknown upstream business field reaches final payload while keeping defaults & generated fields
  const unknownPatch = parsePatchText('{"futureField":"v3","contents":{"text":true}}');
  const exaUnknown = exaDesc.web.plan(
    makeRequest(['--provider', 'exa', '--search', 'web', '--limit', '4']).common,
    exaBaseExtra,
    1,
    { patch: unknownPatch, protectedPaths: exaDesc.protectedPaths, scalarOnly: false },
  );
  assert.equal(exaUnknown.ready, true);
  assert.deepEqual(exaUnknown.plan.params, {
    type: 'auto',
    query: 'web',
    numResults: 4,
    futureField: 'v3',
    contents: { highlights: true, text: true },
  });

  // Object vs non-object overwrite is rejected (no swallowing)
  for (const collide of [
    '{"contents":true}',
    '{"contents":null}',
    '{"contents":[]}',
    '{"type":{"nested":1}}',
  ]) {
    assert.throws(
      () =>
        exaDesc.web.plan(
          makeRequest(['--provider', 'exa', '--search', 'web']).common,
          exaBaseExtra,
          1,
          {
            patch: parsePatchText(collide),
            protectedPaths: exaDesc.protectedPaths,
            scalarOnly: false,
          },
        ),
      PreflightError,
    );
  }

  // Parallel protects entire advanced_settings; Linkup protects outputType
  const parallelDesc = getWebProvider('parallel');
  for (const badParallel of [
    '{"advanced_settings":{"new_leaf":1}}',
    '{"advanced_settings":{}}',
    '{"advanced_settings":null}',
  ]) {
    assert.throws(
      () =>
        parallelDesc.web.plan(
          makeRequest(['--provider', 'parallel', '--search', 'web']).common,
          parallelDesc.web.decode([]),
          1,
          {
            patch: parsePatchText(badParallel),
            protectedPaths: parallelDesc.protectedPaths,
            scalarOnly: false,
          },
        ),
      PreflightError,
    );
  }
  const linkupDesc = getWebProvider('linkup');
  assert.throws(
    () =>
      linkupDesc.web.plan(
        makeRequest(['--provider', 'linkup', '--search', 'web']).common,
        linkupDesc.web.decode([]),
        1,
        {
          patch: parsePatchText('{"outputType":"sourcedAnswer"}'),
          protectedPaths: linkupDesc.protectedPaths,
          scalarOnly: false,
        },
      ),
    PreflightError,
  );

  // Nested forbidden fields inside arrays & streaming variants rejected; invalid escapes do not leak raw parser errors
  assert.throws(() => parsePatchText('{"items":[{"api_key":"secret"}]}'), PreflightError);
  assert.throws(() => parsePatchText('{"items":[{"X-Api-Key":"secret"}]}'), PreflightError);
  assert.throws(
    () => parsePatchText('{"items":[{"webhook_url":"https://evil.test"}]}'),
    PreflightError,
  );
  assert.throws(() => parsePatchText('{"streaming":true}'), PreflightError);
  assert.throws(() => parsePatchText('{"a":1e999}'), PreflightError);
  // Depth boundary: root is depth 1, max depth 16 passes (both empty {} and with scalar/array), depth 17 rejected
  const depth16Empty = `${'{"a":'.repeat(15)}{}${'}'.repeat(15)}`;
  const depth16Scalar = `${'{"a":'.repeat(16)}1${'}'.repeat(16)}`;
  const depth16Array = `${'{"a":'.repeat(15)}[]${'}'.repeat(15)}`;
  const depth17Empty = `${'{"a":'.repeat(16)}{}${'}'.repeat(16)}`;
  const depth17Scalar = `${'{"a":'.repeat(17)}1${'}'.repeat(17)}`;
  const depth17Array = `${'{"a":'.repeat(16)}[]${'}'.repeat(16)}`;
  assert.doesNotThrow(() => parsePatchText(depth16Empty));
  assert.doesNotThrow(() => parsePatchText(depth16Scalar));
  assert.doesNotThrow(() => parsePatchText(depth16Array));
  assert.throws(() => parsePatchText(depth17Empty), PreflightError);
  assert.throws(() => parsePatchText(depth17Scalar), PreflightError);
  assert.throws(() => parsePatchText(depth17Array), PreflightError);

  // Patch errors must NEVER echo input field names, parent keys, or values
  const assertNoEcho = (fn: () => unknown, forbiddenTokens: readonly string[]) => {
    assert.throws(fn, (err: unknown) => {
      assert.ok(err instanceof PreflightError);
      for (const token of forbiddenTokens) {
        assert.equal(
          err.message.includes(token),
          false,
          `error message unexpectedly echoed "${token}": ${err.message}`,
        );
      }
      return true;
    });
  };
  assertNoEcho(() => parsePatchText('{"a":"\\qSECRET_MARKER"}'), ['SECRET_MARKER']);
  assertNoEcho(
    () => parsePatchText('{"DOT_MARKER.sub":"VAL_MARKER"}'),
    ['DOT_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () => parsePatchText('{"ARR_PARENT_MARKER":[{"api_key":"VAL_MARKER"}]}'),
    ['ARR_PARENT_MARKER', 'api_key', 'VAL_MARKER'],
  );
  assertNoEcho(
    () => parsePatchText('{"EMPTY_PARENT_MARKER":{"":"VAL_MARKER"}}'),
    ['EMPTY_PARENT_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () => parsePatchText('{"PROTO_PARENT_MARKER":{"__proto__":{"x":"VAL_MARKER"}}}'),
    ['PROTO_PARENT_MARKER', '__proto__', 'VAL_MARKER'],
  );
  assertNoEcho(
    () =>
      braveDesc.web.plan(
        makeRequest(['--provider', 'brave', '--search', 'web']).common,
        braveBaseExtra,
        1,
        {
          patch: parsePatchText('{"BRAVE_NONSCALAR_MARKER":{"nested":"VAL_MARKER"}}'),
          protectedPaths: braveDesc.protectedPaths,
          scalarOnly: true,
        },
      ),
    ['BRAVE_NONSCALAR_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () =>
      parallelDesc.web.plan(
        makeRequest(['--provider', 'parallel', '--search', 'web']).common,
        parallelDesc.web.decode([]),
        1,
        {
          patch: parsePatchText('{"advanced_settings":{"SUBKEY_MARKER":"VAL_MARKER"}}'),
          protectedPaths: parallelDesc.protectedPaths,
          scalarOnly: false,
        },
      ),
    ['SUBKEY_MARKER', 'VAL_MARKER'],
  );
  assertNoEcho(
    () =>
      applyPatch(
        { contents: { highlights: true } },
        { query: 'web' },
        {
          patch: parsePatchText('{"contents":"COLLIDE_VAL_MARKER"}'),
          protectedPaths: [],
          scalarOnly: false,
        },
      ),
    ['contents', 'COLLIDE_VAL_MARKER'],
  );

  // Brave news response handling: empty news block on valid search envelope returns [],
  // populated news block extracts news rows, and malformed response still throws invalid_response
  const braveNewsPlanRes = braveDesc.web.plan(
    makeRequest(['--provider', 'brave', '--search', 'Node.js']).common,
    braveDesc.web.decode([{ path: 'result_filter', raw: 'news' }]),
    1,
  );
  assert.equal(braveNewsPlanRes.ready, true);
  assert.deepEqual(
    braveDesc.web.extractRows(
      {
        status: 200,
        body: { type: 'search', query: { original: 'Node.js', more_results_available: true } },
      },
      braveNewsPlanRes.plan,
    ),
    [],
  );
  assert.deepEqual(
    braveDesc.web.extractRows(
      {
        status: 200,
        body: { type: 'search', query: { original: 'Node.js', more_results_available: false } },
      },
      braveNewsPlanRes.plan,
    ),
    [],
  );
  assert.equal(
    braveDesc.web.extractRows(
      {
        status: 200,
        body: {
          type: 'search',
          query: { original: 'world news', more_results_available: true },
          web: { results: [] },
          news: {
            type: 'news',
            results: [
              { title: 'Headline', url: 'https://example.com/news/1', description: 'Body' },
            ],
          },
        },
      },
      braveNewsPlanRes.plan,
    ).length,
    1,
  );
  const isInvalidResponse = (err: unknown): boolean =>
    err instanceof ResponseError &&
    err.kind === 'invalid_response' &&
    /missing results array/u.test(err.message);
  assert.throws(
    () => braveDesc.web.extractRows({ status: 200, body: {} }, braveNewsPlanRes.plan),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { type: 'search', query: { original: 'x' }, news: { results: 'bad' } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  // Missing or wrong top-level type must fail even when query.more_results_available === false
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { query: { original: 'Node.js', more_results_available: false } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { type: 'error', query: { original: 'Node.js', more_results_available: false } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        {
          status: 200,
          body: { type: 'error', query: { original: 'Node.js', more_results_available: true } },
        },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        { status: 200, body: { type: 'search', query: {} } },
        braveNewsPlanRes.plan,
      ),
    isInvalidResponse,
  );
  // Web response still requires web.results unless more_results_available === false
  const braveWebPlanRes = braveDesc.web.plan(
    makeRequest(['--provider', 'brave', '--search', 'Node.js']).common,
    braveBaseExtra,
    1,
  );
  assert.equal(braveWebPlanRes.ready, true);
  assert.throws(
    () =>
      braveDesc.web.extractRows(
        { status: 200, body: { type: 'search', query: { more_results_available: true } } },
        braveWebPlanRes.plan,
      ),
    isInvalidResponse,
  );
  assert.deepEqual(
    braveDesc.web.extractRows(
      { status: 200, body: { type: 'search', query: { more_results_available: false } } },
      braveWebPlanRes.plan,
    ),
    [],
  );
  assert.deepEqual(
    braveDesc.web.extractRows(
      { status: 200, body: { query: { more_results_available: false } } },
      braveWebPlanRes.plan,
    ),
    [],
  );

  // Known cross-field / date constraints are enforced on --extra-json too
  const tavilyDesc = getWebProvider('tavily');
  assert.throws(
    () =>
      prepareBatch(
        makeRequest(['--provider', 'tavily', '--search', 'news', '--extra-json', '{"days":3}']),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tavily',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"topic":"news","days":3}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tavily',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"time_range":"week"}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  const tavilyOk = tavilyDesc.web.plan(
    makeRequest(['--provider', 'tavily', '--search', 'news']).common,
    tavilyDesc.web.decode([]),
    1,
    {
      patch: parsePatchText('{"topic":"news","days":3}'),
      protectedPaths: tavilyDesc.protectedPaths,
      scalarOnly: false,
    },
  );
  assert.equal(tavilyOk.ready, true);
  assert.equal(tavilyOk.plan.params.days, 3);

  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tinyfish',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"recency_minutes":60}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'tinyfish',
          '--search',
          'paper',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"domain_type":"research_paper"}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'perplexity',
          '--search',
          'news',
          '--after',
          '2026-01-01',
          '--extra-json',
          '{"search_recency_filter":"week"}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );
  assert.throws(
    () =>
      prepareBatch(
        makeRequest([
          '--provider',
          'keenable',
          '--search',
          'docs',
          '--extra-json',
          '{"safety_mode":"strict","disable_cards":true}',
        ]),
        allKeysConfig(),
      ),
    PreflightError,
  );

  // Ancestor vs sibling leaf protection in applyPatch: protected "a.b" allows {"a":{"c":1}}, rejects empty/null/array/descendant
  const siblingResult = applyPatch(
    { a: { b: 1 } },
    { a: { b: 1 } },
    { patch: parsePatchText('{"a":{"c":2}}'), protectedPaths: ['a.b'], scalarOnly: false },
  );
  assert.deepEqual(siblingResult, { a: { b: 1, c: 2 } });
  for (const badAncestor of [
    '{"a":{}}',
    '{"a":null}',
    '{"a":[]}',
    '{"a":"x"}',
    '{"a":{"b":2}}',
    '{"a":{"b":{"sub":1}}}',
  ]) {
    assert.throws(
      () =>
        applyPatch(
          { a: { b: 1 } },
          { a: { b: 1 } },
          { patch: parsePatchText(badAncestor), protectedPaths: ['a.b'], scalarOnly: false },
        ),
      PreflightError,
    );
  }

  // Multi-provider rejects --extra-json-file BEFORE attempting to read the file
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa,tavily',
        '--search',
        'web',
        '--extra-json-file',
        '/definitely/does/not/exist.json',
      ]),
    (err: unknown) => {
      assert.ok(err instanceof PreflightError);
      assert.match(err.message, /仅支持单渠道模式/u);
      return true;
    },
  );
  // --extra-json and --extra-json-file mutually exclusive; duplicate rejected
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'web',
        '--extra-json',
        '{"a":1}',
        '--extra-json',
        '{"b":2}',
      ]),
    PreflightError,
  );
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'web',
        '--extra-json',
        '{"a":1}',
        '--extra-json-file',
        '/tmp/x.json',
      ]),
    PreflightError,
  );
});

test('patch file: --extra-json-file validates regular UTF-8 files, rejects URLs, devices, invalid UTF-8 and oversized files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'platypus-patch-'));
  try {
    const validFile = join(dir, 'patch.json');
    await writeFile(validFile, '{"livecrawl":"always","future_opt":42}', 'utf8');
    const req = makeRequest([
      '--provider',
      'exa',
      '--search',
      'web',
      '--extra-json-file',
      validFile,
    ]);
    assert.equal(req.selection.mode, 'single');
    assert.equal(req.patch?.source, 'file');
    assert.deepEqual({ ...req.patch?.value }, { livecrawl: 'always', future_opt: 42 });

    const invalidUtf8 = join(dir, 'bad-utf8.json');
    await writeFile(invalidUtf8, Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]));
    assert.throws(
      () => makeRequest(['--provider', 'exa', '--search', 'web', '--extra-json-file', invalidUtf8]),
      PreflightError,
    );

    const bigFile = join(dir, 'big.json');
    await writeFile(bigFile, `{"a":"${'x'.repeat(70 * 1024)}"}`, 'utf8');
    assert.throws(
      () => makeRequest(['--provider', 'exa', '--search', 'web', '--extra-json-file', bigFile]),
      PreflightError,
    );

    for (const badPath of [dir, '/dev/null', 'https://example.com/a.json', 'file:///etc/passwd']) {
      assert.throws(
        () => makeRequest(['--provider', 'exa', '--search', 'web', '--extra-json-file', badPath]),
        PreflightError,
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('domains: repeated flags and JSON arrays, Brave 400-char boundary, TinyFish 1000-char CSV boundary', () => {
  const reqRepeat = makeRequest([
    '--provider',
    'brave,tinyfish',
    '--search',
    'release',
    '--include_domains',
    'nodejs.org',
    '--include_domains',
    'python.org',
  ]);
  assert.deepEqual(reqRepeat.common.domains.include, ['nodejs.org', 'python.org']);

  // Mixing JSON array and repeat fails
  assert.throws(
    () =>
      makeRequest([
        '--provider',
        'exa',
        '--search',
        'release',
        '--include_domains',
        '["nodejs.org"]',
        '--include_domains',
        'python.org',
      ]),
    PreflightError,
  );

  // Brave <= 400 vs > 400
  const braveDesc = getWebProvider('brave');
  const shortPlan = braveDesc.web.plan(reqRepeat.common, braveDesc.web.decode([]), 1);
  assert.equal(shortPlan.ready, true);
  assert.equal(shortPlan.plan.params.q, 'release (site:nodejs.org OR site:python.org)');

  const longQuery = 'a'.repeat(390);
  const longReq = makeRequest([
    '--provider',
    'brave',
    '--search',
    longQuery,
    '--include_domains',
    'nodejs.org',
  ]);
  const longPlan = braveDesc.web.plan(longReq.common, braveDesc.web.decode([]), 1);
  assert.equal(longPlan.ready, true);
  assert.equal(longPlan.plan.params.q, longQuery);
});

test('D5: 3-state unified response v2 (ok / failed / skipped) and secret-safe HTTP error handling', async () => {
  const cfg = configFrom({
    PLATYPUS_EXA_API_KEY: 'sk-super-secret-exa-1234567890',
    PLATYPUS_TAVILY_API_KEY: 'tvly-super-secret-tavily-1234567890',
    // brave intentionally unconfigured
  });

  const req = makeRequest(['--provider', 'exa,tavily,brave', '--search', 'typescript'], cfg);
  let calls = 0;
  const mockFetch: typeof fetch = async (input) => {
    calls++;
    const url = String(input);
    if (url.includes('exa.ai')) {
      return jsonResponse({ results: [] }, 200);
    }
    if (url.includes('tavily.com')) {
      return new Response('secret leak tvly-super-secret-tavily-1234567890', {
        status: 401,
        headers: { 'x-request-id': 'req-tav-401' },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const res: UnifiedResponseDTO = await searchService.search(req, cfg, mockFetch);
  assert.equal(calls, 2); // brave skipped without network call
  assert.equal(res.schema_version, 2);
  assert.equal(res.mode, 'fusion');
  assert.equal(res.ok, true);
  assert.deepEqual(res.successful_providers, ['exa']);
  assert.equal(res.failures.length, 1);
  assert.equal(res.failures[0]?.provider, 'tavily');
  assert.equal(res.failures[0]?.kind, 'http_error');
  assert.equal(res.failures[0]?.http_status, 401);
  assert.equal(res.failures[0]?.reason, 'HTTP 401; request_id=req-tav-401');
  assert.equal(JSON.stringify(res).includes('tvly-super-secret'), false);
  assert.deepEqual(res.skipped, [{ provider: 'brave', reason: 'not_configured' }]);
  assert.equal(res.ai.status, 'disabled');
  assert.equal(res.ai_error_log, null);
  assert.equal('used_provider' in res, false);
});

test('all unconfigured returns ok=false, 11 skipped, 0 failures, 0 network requests', async () => {
  const emptyCfg = configFrom({});
  const req = makeRequest(['--provider', 'all', '--search', 'hello'], emptyCfg);
  let calls = 0;
  const mockFetch: typeof fetch = async () => {
    calls++;
    return jsonResponse({});
  };
  const res = await searchService.search(req, emptyCfg, mockFetch);
  assert.equal(calls, 0);
  assert.equal(res.ok, false);
  assert.equal(res.successful_providers.length, 0);
  assert.equal(res.failures.length, 0);
  assert.equal(res.skipped.length, 11);
  assert.equal(res.ai.status, 'disabled');
});

test('RRF fusion, canonical URL dedup, and max_per_host accounting conservation', async () => {
  const cfg = allKeysConfig();
  const req = makeRequest(
    ['--provider', 'exa,tavily', '--search', 'rrf', '--limit', '5', '--max_per_host', '1'],
    cfg,
  );

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('exa.ai')) {
      return jsonResponse({
        results: [
          { url: 'https://example.com/a?utm_source=x', title: 'Page A', highlights: ['Exa A'] },
          { url: 'https://example.com/a#section', title: 'Page A dup', highlights: ['Exa A dup'] },
        ],
      });
    }
    return jsonResponse({
      results: [
        { url: 'https://example.com/b', title: 'Page B', content: 'Tavily B' },
        { url: 'https://example.com/a', title: 'Page A', content: 'Tavily A' },
      ],
    });
  };

  const res = await searchService.search(req, cfg, mockFetch);
  assert.equal(res.ok, true);
  assert.equal(res.unique_candidates, 2);
  // /a has votes from exa (rank 1, coef 1.5 -> 1.5/61) + tavily (rank 2, coef 1.0 -> 1.0/62)
  // /b has vote from tavily (rank 1, coef 1.0 -> 1.0/61), blocked by max_per_host=1
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0]?.url, 'https://example.com/a?utm_source=x');
  assert.deepEqual(res.results[0]?.providers, ['exa', 'tavily']);
  assert.deepEqual(res.results[0]?.source_ranks, { exa: 1, tavily: 2 });
  const expectedScore = 1.5 / 61 + 1.0 / 62;
  assert.ok(Math.abs((res.results[0]?.score ?? 0) - expectedScore) < 1e-12);

  // Conservation check: received = accepted + duplicates + filtered
  for (const id of ['exa', 'tavily'] as const) {
    const st = res.providers[id];
    assert.ok(st);
    assert.equal(st.received, st.accepted + st.duplicates + st.filtered);
    const sumDropped = Object.values(st.dropped_by_reason).reduce((a, b) => a + b, 0);
    assert.equal(st.filtered, sumDropped);
  }

  // Canonical URL preserves signed queries and hash routes
  assert.equal(
    canonicalUrl(new URL('https://cdn.example.com/f?utm_source=a&sig=xyz&b=1#/route')),
    'https://cdn.example.com/f?utm_source=a&sig=xyz&b=1#/route',
  );
  assert.equal(
    canonicalUrl(new URL('https://example.com/p?utm_medium=cpc&id=42#top')),
    'https://example.com/p?id=42',
  );
});

test('D6 + Task2 + F1/F2/F3: AI cleaning sends snippets only (no rank), validates strictly, redacts secrets, and survives log I/O failure', async () => {
  type MockMode =
    | 'ok'
    | 'ok_sse'
    | 'http400_leak'
    | 'http400_short_secret'
    | 'http200_error'
    | 'object_extra_field'
    | 'added_url'
    | 'truncated_url'
    | 'case_changed_url'
    | 'relative_md_link'
    | 'preserved_url'
    | 'wrong_count';
  let mode: MockMode = 'ok';
  let lastRequestBody = '';

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      lastRequestBody = body;
      if (mode === 'http400_leak') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'bad_req_400',
              message: 'upstream boom with sk-ai-secret-9999999999',
              api_key: 'other-secret-placeholder-xyz',
              other_provider: 'exa-secret-placeholder-abc',
            },
          }),
        );
        return;
      }
      if (mode === 'http400_short_secret') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'short_err',
              message: 'short key q7z and ED leaked here',
            },
          }),
        );
        return;
      }
      if (mode === 'http200_error') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message: 'quota exceeded',
              code: 'rate_limit_429',
              type: 'billing_error',
            },
          }),
        );
        return;
      }
      if (mode === 'ok_sse') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({
            choices: [{ index: 0, delta: { role: 'assistant', content: '["Clean A",' } }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{ index: 0, delta: { content: '"Clean C"]' }, finish_reason: 'stop' }],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      let content: unknown;
      if (mode === 'ok') {
        content = ['Clean A', 'Clean C'];
      } else if (mode === 'object_extra_field') {
        content = [
          { rank: 1, cleaned_snippet: 'Clean A', extra: true },
          { rank: 3, cleaned_snippet: 'Clean C' },
        ];
      } else if (mode === 'added_url') {
        content = ['Clean A https://injected.example.com/evil', 'Clean C'];
      } else if (mode === 'truncated_url') {
        content = ['See https://site.test/CaseSensitive', 'Clean C'];
      } else if (mode === 'case_changed_url') {
        content = ['See https://site.test/casesensitive/path', 'Clean C'];
      } else if (mode === 'relative_md_link') {
        content = ['See [download](path)', 'Clean C'];
      } else if (mode === 'preserved_url') {
        content = ['See https://SITE.TEST/CaseSensitive/path', 'Clean C'];
      } else {
        content = ['Only one'];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify(content) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const aiCfg = allKeysConfig({
    PLATYPUS_EXA_API_KEY: 'exa-secret-placeholder-abc',
    PLATYPUS_AI_FORMAT: 'openai',
    PLATYPUS_AI_API_KEY: 'sk-ai-secret-9999999999',
    PLATYPUS_AI_MODEL: 'mock-cleaner',
    PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
    PLATYPUS_AI_TIMEOUT: '10',
  });

  const searchMockFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        { url: 'https://example.com/a', title: 'Title A', highlights: ['Raw noisy snippet A'] },
        { url: 'https://example.com/b', title: 'Title B', highlights: [] },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  try {
    // 1. Success path: ONLY snippets JSON array sent (no query, no rank, no metadata) in both JSON and SSE
    mode = 'ok';
    const queryMarker = 'UNIQUE_QUERY_MARKER_98765';
    const reqOk = makeRequest(['--provider', 'exa', '--search', queryMarker], aiCfg, {
      aiEnabled: true,
    });
    const resOk = await searchService.search(reqOk, aiCfg, searchMockFetch);
    assert.equal(resOk.ok, true);
    assert.equal(resOk.ai.status, 'ok');
    assert.equal(resOk.ai.reason, null);
    assert.equal(resOk.ai_error_log, null);
    assert.equal(resOk.results[0]?.snippet, 'Raw noisy snippet A');
    assert.equal(resOk.results[0]?.cleaned_snippet, 'Clean A');
    assert.equal(resOk.results[1]?.snippet, null);
    assert.equal(resOk.results[1]?.cleaned_snippet, undefined);
    assert.equal(resOk.results[2]?.snippet, 'Raw noisy snippet C');
    assert.equal(resOk.results[2]?.cleaned_snippet, 'Clean C');

    const sentPayload = JSON.parse(lastRequestBody) as {
      messages: Array<{ role: string; content: string }>;
    };
    const systemMsg = sentPayload.messages.find((m) => m.role === 'system')?.content ?? '';
    const userMsg = sentPayload.messages.find((m) => m.role === 'user')?.content ?? '';
    assert.equal(systemMsg.includes(queryMarker), false);
    assert.equal(userMsg.includes(queryMarker), false);
    assert.equal(userMsg, JSON.stringify(['Raw noisy snippet A', 'Raw noisy snippet C']));

    // SSE streaming mode also sends ONLY snippets JSON array without query
    mode = 'ok_sse';
    const sseCfg = allKeysConfig({
      PLATYPUS_EXA_API_KEY: 'exa-secret-placeholder-abc',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'sk-ai-secret-9999999999',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
      PLATYPUS_AI_STREAMBLE: 'true',
    });
    const resSse = await searchService.search(reqOk, sseCfg, searchMockFetch);
    assert.equal(resSse.ok, true);
    assert.equal(resSse.ai.status, 'ok');
    assert.equal(resSse.results[0]?.cleaned_snippet, 'Clean A');
    const ssePayload = JSON.parse(lastRequestBody) as {
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(
      ssePayload.messages.find((m) => m.role === 'user')?.content,
      JSON.stringify(['Raw noisy snippet A', 'Raw noisy snippet C']),
    );
    assert.equal(lastRequestBody.includes(queryMarker), false);

    // 1b. F2: Short (2-3 char) configured secrets are redacted without corrupting [REDACTED]
    mode = 'http400_short_secret';
    const shortSecretCfg = allKeysConfig({
      PLATYPUS_EXA_API_KEY: 'q7z',
      PLATYPUS_TAVILY_API_KEY: 'ED',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'k9m2',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const resShortLeak = await searchService.search(reqOk, shortSecretCfg, searchMockFetch);
    assert.equal(resShortLeak.ai.status, 'failed');
    assert.ok(resShortLeak.ai_error_log);
    const shortLeakLog = await readFile(resShortLeak.ai_error_log, 'utf8');
    assert.equal(shortLeakLog.includes('q7z'), false);
    assert.equal(shortLeakLog.includes(' and ED '), false);
    assert.equal(shortLeakLog.includes('[REDACTED]'), true);
    assert.equal(shortLeakLog.includes('[R[REDACTED]'), false);
    await rm(resShortLeak.ai_error_log, { force: true });

    // 1c. F3: URL link target checks reject truncated URL, case-changed path, and relative markdown links
    const urlMockFetch: typeof fetch = async () =>
      jsonResponse({
        results: [
          {
            url: 'https://example.com/a',
            title: 'Title A',
            highlights: ['See https://site.test/CaseSensitive/path for full details'],
          },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });
    for (const badUrlMode of ['truncated_url', 'case_changed_url', 'relative_md_link'] as const) {
      mode = badUrlMode;
      const resBadUrl = await searchService.search(reqOk, aiCfg, urlMockFetch);
      assert.equal(resBadUrl.ok, true);
      assert.equal(resBadUrl.ai.status, 'failed');
      assert.equal(resBadUrl.ai.reason, 'ai_invalid_output');
      assert.equal(resBadUrl.results[0]?.cleaned_snippet, undefined);
      assert.ok(resBadUrl.ai_error_log);
      await rm(resBadUrl.ai_error_log, { force: true });
    }
    mode = 'preserved_url';
    const resPreservedUrl = await searchService.search(reqOk, aiCfg, urlMockFetch);
    assert.equal(resPreservedUrl.ok, true);
    assert.equal(resPreservedUrl.ai.status, 'ok');
    assert.equal(
      resPreservedUrl.results[0]?.cleaned_snippet,
      'See https://SITE.TEST/CaseSensitive/path',
    );

    // 2. F2: HTTP 400 with AI key, other provider key, and JSON "api_key" field -> all redacted
    mode = 'http400_leak';
    const resLeak = await searchService.search(reqOk, aiCfg, searchMockFetch);
    assert.equal(resLeak.ok, true);
    assert.equal(resLeak.ai.status, 'failed');
    assert.equal(resLeak.ai.reason, 'ai_upstream_http_error');
    assert.ok(resLeak.ai_error_log);
    const leakLog = await readFile(resLeak.ai_error_log, 'utf8');
    assert.match(leakLog, /^\d{4}-\d{2}-\d{2}T.+ : ai-clean\(mock-cleaner\) : .+$/mu);
    assert.equal(leakLog.includes('sk-ai-secret-9999999999'), false);
    assert.equal(leakLog.includes('other-secret-placeholder-xyz'), false);
    assert.equal(leakLog.includes('exa-secret-placeholder-abc'), false);
    assert.equal(leakLog.includes('bad_req_400'), true);
    await rm(resLeak.ai_error_log, { force: true });

    // 3. F3: HTTP 200 carrying structured error object preserves code/type
    mode = 'http200_error';
    const res200Err = await searchService.search(reqOk, aiCfg, searchMockFetch);
    assert.equal(res200Err.ai.status, 'failed');
    assert.equal(res200Err.ai.reason, 'ai_upstream_error');
    assert.ok(res200Err.ai_error_log);
    const err200Log = await readFile(res200Err.ai_error_log, 'utf8');
    assert.equal(err200Log.includes('rate_limit_429'), true);
    assert.equal(err200Log.includes('billing_error'), true);
    await rm(res200Err.ai_error_log, { force: true });

    // 4. F3: Reject objects / extra fields, newly added URLs, and count mismatch
    for (const invalidMode of ['object_extra_field', 'added_url', 'wrong_count'] as const) {
      mode = invalidMode;
      const resInv = await searchService.search(reqOk, aiCfg, searchMockFetch);
      assert.equal(resInv.ok, true);
      assert.equal(resInv.ai.status, 'failed');
      assert.equal(resInv.ai.reason, 'ai_invalid_output');
      assert.equal(resInv.results[0]?.cleaned_snippet, undefined);
      assert.ok(resInv.ai_error_log);
      await rm(resInv.ai_error_log, { force: true });
    }

    // 5. F3: Invalid --ai-timeout 0 classifies as ai_config_error, NOT ai_timeout
    const reqBadTimeout = makeRequest(['--provider', 'exa', '--search', 'clean'], aiCfg, {
      aiEnabled: true,
      aiTimeoutRaw: '0',
    });
    const resBadTimeout = await searchService.search(reqBadTimeout, aiCfg, searchMockFetch);
    assert.equal(resBadTimeout.ok, true);
    assert.equal(resBadTimeout.ai.status, 'failed');
    assert.equal(resBadTimeout.ai.reason, 'ai_config_error');
    if (resBadTimeout.ai_error_log) await rm(resBadTimeout.ai_error_log, { force: true });

    // 6. F1: Unwritable TMPDIR (regular file -> ENOTDIR) must NOT lose search results
    const tmpSandbox = await mkdtemp(join(tmpdir(), 'platypus-f1-'));
    const blockingFile = join(tmpSandbox, 'not-a-dir');
    await writeFile(blockingFile, 'block', 'utf8');
    const prevTmp = process.env.TMPDIR;
    process.env.TMPDIR = blockingFile;
    try {
      mode = 'http400_leak';
      const resNoLog = await searchService.search(reqOk, aiCfg, searchMockFetch);
      assert.equal(resNoLog.ok, true);
      assert.equal(resNoLog.results.length, 3);
      assert.equal(resNoLog.results[0]?.snippet, 'Raw noisy snippet A');
      assert.equal(resNoLog.ai.status, 'failed');
      assert.equal(resNoLog.ai_error_log, null);
    } finally {
      if (prevTmp === undefined) Reflect.deleteProperty(process.env, 'TMPDIR');
      else process.env.TMPDIR = prevTmp;
      await rm(tmpSandbox, { recursive: true, force: true });
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('F2 + F4 + F5 + F6: request_id redaction, cross-field/date validation, invalid base URL request_error, Exa deep/userLocation, and immutable stats', async () => {
  // F2: X-Request-ID containing a configured API key must not leak into failure reason
  const secretKey = 'exa-secret-reqid-placeholder';
  const cfgLeak = configFrom({ PLATYPUS_EXA_API_KEY: secretKey });
  const reqLeak = makeRequest(['--provider', 'exa', '--search', 'test'], cfgLeak);
  const resLeak = await searchService.search(
    reqLeak,
    cfgLeak,
    async () => new Response('denied', { status: 403, headers: { 'X-Request-ID': secretKey } }),
  );
  assert.equal(resLeak.ok, false);
  assert.equal(resLeak.failures[0]?.reason, 'HTTP 403');
  assert.equal(JSON.stringify(resLeak).includes(secretKey), false);

  // F2: Short (3-char) configured secret in X-Request-ID header must also be redacted
  const shortSecret = 'q7z';
  const cfgShort = configFrom({ PLATYPUS_EXA_API_KEY: shortSecret });
  const reqShort = makeRequest(['--provider', 'exa', '--search', 'test'], cfgShort);
  const resShort = await searchService.search(
    reqShort,
    cfgShort,
    async () => new Response('denied', { status: 403, headers: { 'X-Request-ID': 'req-q7z-1' } }),
  );
  assert.equal(resShort.ok, false);
  assert.equal(resShort.failures[0]?.reason, 'HTTP 403');
  assert.equal(resShort.providers.exa?.reason, 'HTTP 403');
  assert.equal(JSON.stringify(resShort).includes(shortSecret), false);

  // F4 / D4: Exa supports --type deep in single mode, but rejects dedicated params in multi-provider mode
  const exaDeepReq = makeRequest([
    '--provider',
    'exa',
    '--search',
    'deep test',
    '--type',
    'deep',
    '--userLocation',
    'US',
    '--category',
    'people',
  ]);
  const exaDesc = getWebProvider('exa');
  const exaExtra = exaDesc.web.decode(exaDeepReq.extension ?? []);
  const exaPlan = exaDesc.web.plan(exaDeepReq.common, exaExtra, 1);
  assert.equal(exaPlan.ready, true);
  assert.equal(exaPlan.plan.params.type, 'deep');
  assert.equal(exaPlan.plan.params.userLocation, 'US');
  assert.equal(exaPlan.plan.params.category, 'people');

  assert.throws(
    () => makeRequest(['--provider', 'exa,tavily', '--search', 'deep multi', '--type', 'deep']),
    PreflightError,
  );

  // F6 type-level check: provider-bound E & P reject cross-provider extra and plan (including structurally similar Tavily vs Perplexity)
  const tavilyDesc = getWebProvider('tavily');
  const perplexityDesc = getWebProvider('perplexity');
  const tavilyExtra = tavilyDesc.web.decode([]);
  const tavilyPlanRes = tavilyDesc.web.plan(exaDeepReq.common, tavilyExtra, 1);
  assert.equal(tavilyPlanRes.ready, true);
  const _typeCheckCrossParams = (ctx: Parameters<typeof exaDesc.web.buildRequest>[1]) => {
    // @ts-expect-error Tavily plan must not be assignable to Exa buildRequest
    const _a = exaDesc.web.buildRequest(tavilyPlanRes.plan, ctx);
    // @ts-expect-error Tavily plan must not be assignable to structurally similar Perplexity buildRequest
    const _b = perplexityDesc.web.buildRequest(tavilyPlanRes.plan, ctx);
    // @ts-expect-error Tavily decoded extra must not be assignable to Exa plan
    const _c = exaDesc.web.plan(exaDeepReq.common, tavilyExtra, 1);
    // @ts-expect-error Tavily decoded extra must not be assignable to Perplexity plan
    const _d = perplexityDesc.web.plan(exaDeepReq.common, tavilyExtra, 1);
    // @ts-expect-error mergeProviderParams must reject cross-provider extra without union inference
    const _e = mergeProviderParams('exa', exaDesc.options, {}, {}, tavilyExtra);
    // @ts-expect-error mergeProviderParams must reject explicit union widening with single-provider extra
    const _f = mergeProviderParams<'exa' | 'tavily'>('exa', exaDesc.options, {}, {}, tavilyExtra);
    return [_a, _b, _c, _d, _e, _f];
  };
  assert.equal(typeof _typeCheckCrossParams, 'function');

  // F5: Tavily days requires topic=news
  const badTavilyDays = makeRequest([
    '--provider',
    'tavily',
    '--search',
    'news',
    '--topic',
    'general',
    '--days',
    '3',
  ]);
  assert.throws(() => prepareBatch(badTavilyDays, allKeysConfig()), PreflightError);

  // F5: Perplexity last_updated_after_filter rejects invalid calendar date even when unconfigured
  const badPplxDate = makeRequest(
    ['--provider', 'perplexity', '--search', 'date', '--last_updated_after_filter', '02/31/2024'],
    configFrom({}),
  );
  assert.throws(() => prepareBatch(badPplxDate, configFrom({})), PreflightError);

  // F5: Invalid base URL for Exa, Tavily, Brave classifies as request_error with http_status=null and 0 fetches
  const badBaseCfg = allKeysConfig({
    PLATYPUS_EXA_BASE_URL: 'not a valid url',
    PLATYPUS_TAVILY_BASE_URL: 'ftp://invalid.example.com',
    PLATYPUS_BRAVE_BASE_URL: '://bad',
  });
  const badBaseReq = makeRequest(['--provider', 'exa,tavily,brave', '--search', 'url'], badBaseCfg);
  let fetchCount = 0;
  const badBaseRes = await searchService.search(badBaseReq, badBaseCfg, async () => {
    fetchCount++;
    return jsonResponse({ results: [] });
  });
  assert.equal(fetchCount, 0);
  assert.equal(badBaseRes.failures.length, 3);
  for (const f of badBaseRes.failures) {
    assert.equal(f.kind, 'request_error');
    assert.equal(f.http_status, null);
  }

  // F6: Provider stats snapshot (including time object) is deeply frozen/immutable
  const okRes = await searchService.search(
    makeRequest(['--provider', 'exa', '--search', 'immut', '--between', '2024-10-29,2024-10-29']),
    allKeysConfig(),
    async () => jsonResponse({ results: [{ url: 'https://example.com/1', title: 'T1' }] }),
  );
  assert.equal(Object.isFrozen(okRes.providers.exa), true);
  assert.equal(Object.isFrozen(okRes.providers.exa?.dropped_by_reason), true);
  assert.equal(typeof okRes.providers.exa?.time, 'object');
  assert.equal(Object.isFrozen(okRes.providers.exa?.time), true);
  assert.throws(() => {
    (okRes.providers.exa?.time as Record<string, string>).startPublishedDate = 'mutated';
  }, TypeError);
});

test('Refactor3: F2 field-name overlap & model label redaction, F3 comma/paren/ref links', async () => {
  type R3Mode =
    | 'http400_field_overlap'
    | 'http200_field_overlap'
    | 'http200_model_label'
    | 'comma_after'
    | 'comma_before'
    | 'comma_same'
    | 'paren_title_link'
    | 'ref_style_link';
  let mode: R3Mode = 'http400_field_overlap';

  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (mode === 'http400_field_overlap') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message: 'auth failed',
              api_key: 'indep-random-api-val-7711',
              token: 'indep-random-tok-val-8822',
            },
          }),
        );
        return;
      }
      if (mode === 'http200_field_overlap') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'invalid_auth',
              api_key: 'indep-random-api-val-7711',
              token: 'indep-random-tok-val-8822',
            },
          }),
        );
        return;
      }
      if (mode === 'http200_model_label') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'bad_model', message: 'model error' } }));
        return;
      }
      let content: string[];
      if (mode === 'comma_after') {
        content = ['See https://site.test/t?tags=a,c', 'Clean C'];
      } else if (mode === 'comma_before') {
        content = ['See https://site.test/t?tags=x,b', 'Clean C'];
      } else if (mode === 'comma_same') {
        content = ['See https://site.test/t?tags=a,b', 'Clean C'];
      } else if (mode === 'paren_title_link') {
        content = ['[下载](/new (标题))', 'Clean C'];
      } else {
        content = ['[下载][doc]\n\n[doc]: /new', 'Clean C'];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify(content) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const snippetFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        {
          url: 'https://example.com/a',
          title: 'Title A',
          highlights: ['See https://site.test/t?tags=a,b for tag details and full info'],
        },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  try {
    // F2-a: 2-char and 1-char secrets overlapping sensitive field names ("pi" in api_key, "k" in token/api_key)
    const overlapCfg = allKeysConfig({
      PLATYPUS_BRAVE_API_KEY: 'pi',
      PLATYPUS_YOU_API_KEY: 'k',
      PLATYPUS_TAVILY_API_KEY: 'ED',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r3-placeholder',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqOverlap = makeRequest(['--provider', 'exa', '--search', 'overlap'], overlapCfg, {
      aiEnabled: true,
    });
    for (const errMode of ['http400_field_overlap', 'http200_field_overlap'] as const) {
      mode = errMode;
      const resErr = await searchService.search(reqOverlap, overlapCfg, snippetFetch);
      assert.equal(resErr.ai.status, 'failed');
      assert.ok(resErr.ai_error_log);
      const logLine = await readFile(resErr.ai_error_log, 'utf8');
      assert.equal(logLine.includes('indep-random-api-val-7711'), false);
      assert.equal(logLine.includes('indep-random-tok-val-8822'), false);
      assert.equal(logLine.includes('[REDACTED]'), true);
      assert.equal(logLine.includes('[R[REDACTED]'), false);
      await rm(resErr.ai_error_log, { force: true });
    }

    // F2-b: Model label containing a configured long secret is redacted in the full log line
    mode = 'http200_model_label';
    const longSecret = 'exa-long-secret-model-leak-998877';
    const modelLeakCfg = allKeysConfig({
      PLATYPUS_EXA_API_KEY: longSecret,
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r3-placeholder',
      PLATYPUS_AI_MODEL: `custom-${longSecret}-v1`,
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqModelLeak = makeRequest(['--provider', 'exa', '--search', 'model'], modelLeakCfg, {
      aiEnabled: true,
    });
    const resModelLeak = await searchService.search(reqModelLeak, modelLeakCfg, snippetFetch);
    assert.equal(resModelLeak.ai.status, 'failed');
    assert.ok(resModelLeak.ai_error_log);
    const modelLogLine = await readFile(resModelLeak.ai_error_log, 'utf8');
    assert.equal(modelLogLine.includes(longSecret), false);
    assert.match(modelLogLine, /ai-clean\(custom-\[REDACTED\]-v1\)/u);
    await rm(resModelLeak.ai_error_log, { force: true });

    // F3: Comma-separated query params, parenthesized title links, and reference-style links
    const aiCfg = allKeysConfig({
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r3-placeholder',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqLinks = makeRequest(['--provider', 'exa', '--search', 'links'], aiCfg, {
      aiEnabled: true,
    });
    for (const badMode of [
      'comma_after',
      'comma_before',
      'paren_title_link',
      'ref_style_link',
    ] as const) {
      mode = badMode;
      const resBad = await searchService.search(reqLinks, aiCfg, snippetFetch);
      assert.equal(resBad.ok, true);
      assert.equal(resBad.ai.status, 'failed');
      assert.equal(resBad.ai.reason, 'ai_invalid_output');
      assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
      assert.ok(resBad.ai_error_log);
      await rm(resBad.ai_error_log, { force: true });
    }
    mode = 'comma_same';
    const resGood = await searchService.search(reqLinks, aiCfg, snippetFetch);
    assert.equal(resGood.ok, true);
    assert.equal(resGood.ai.status, 'ok');
    assert.equal(resGood.results[0]?.cleaned_snippet, 'See https://site.test/t?tags=a,b');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Refactor4: F2 embedded JSON error redaction (HTTP 400 & 200), F3 balanced-paren URLs (JSON & SSE)', async () => {
  type R4Case =
    | 'http400_obj'
    | 'http400_str'
    | 'http200_obj'
    | 'http200_str'
    | 'paren_bare_keep'
    | 'paren_bare_mod_inside'
    | 'paren_bare_truncate'
    | 'paren_bare_mod_prefix'
    | 'paren_md_keep'
    | 'paren_md_mod_after'
    | 'paren_md_mod_prefix';

  let currentCase: R4Case = 'http400_obj';
  let useSse = false;
  let indepApiKey = 'indep-r4-api-1111';
  let indepToken = 'indep-r4-tok-2222';
  const configuredControl = 'cfg-r4-control-9999';

  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (
        currentCase === 'http400_obj' ||
        currentCase === 'http400_str' ||
        currentCase === 'http200_obj' ||
        currentCase === 'http200_str'
      ) {
        const sensitivePayload = {
          api_key: indepApiKey,
          token: indepToken,
          detail: 'upstream_diag_ok',
        };
        const statusCode = currentCase.startsWith('http400') ? 400 : 200;
        const message = currentCase.endsWith('_str')
          ? JSON.stringify(sensitivePayload)
          : sensitivePayload;
        res.writeHead(statusCode, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              type: 'invalid_request_error',
              code: 'bad_upstream_payload',
              control: configuredControl,
              message,
            },
          }),
        );
        return;
      }

      const contentMap: Record<
        Exclude<R4Case, 'http400_obj' | 'http400_str' | 'http200_obj' | 'http200_str'>,
        string[]
      > = {
        paren_bare_keep: ['See https://site.test/wiki/Foo_(Bar)', 'Clean C'],
        paren_bare_mod_inside: ['See https://site.test/wiki/Foo_(Baz)', 'Clean C'],
        paren_bare_truncate: ['See https://site.test/wiki/Foo_', 'Clean C'],
        paren_bare_mod_prefix: ['See https://site.test/wiki/Foo2_(Baz)', 'Clean C'],
        paren_md_keep: ['[源](/wiki/Foo_(Bar)/v1)', 'Clean C'],
        paren_md_mod_after: ['[源](/wiki/Foo_(Bar)/v2)', 'Clean C'],
        paren_md_mod_prefix: ['[源](/wiki/Foo2_(Bar)/v2)', 'Clean C'],
      };
      const payload = JSON.stringify(contentMap[currentCase]);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunk1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, 12) } }],
        });
        const chunk2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(12) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${chunk1}\n\ndata: ${chunk2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const bareSnippetFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        {
          url: 'https://example.com/a',
          title: 'Title A',
          highlights: ['See https://site.test/wiki/Foo_(Bar) for detailed reference notes'],
        },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  const mdSnippetFetch: typeof fetch = async () =>
    jsonResponse({
      results: [
        {
          url: 'https://example.com/a',
          title: 'Title A',
          highlights: ['[源](/wiki/Foo_(Bar)/v1) 附带较长背景说明文字'],
        },
        { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
      ],
    });

  try {
    // F2: HTTP 400 and HTTP 200 business error, both direct object and JSON.stringify embedded string
    const errCfg = allKeysConfig({
      PLATYPUS_BRAVE_API_KEY: configuredControl,
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r4-placeholder',
      PLATYPUS_AI_MODEL: 'mock-cleaner',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqErr = makeRequest(['--provider', 'exa', '--search', 'f2-r4'], errCfg, {
      aiEnabled: true,
    });
    for (const [errCase, expectedReason] of [
      ['http400_obj', 'ai_upstream_http_error'],
      ['http400_str', 'ai_upstream_http_error'],
      ['http200_obj', 'ai_upstream_error'],
      ['http200_str', 'ai_upstream_error'],
    ] as const) {
      indepApiKey = `indep-api-${errCase}-rand77`;
      indepToken = `indep-tok-${errCase}-rand88`;
      currentCase = errCase;
      useSse = false;
      const resErr = await searchService.search(reqErr, errCfg, bareSnippetFetch);
      assert.equal(resErr.ok, true);
      assert.equal(resErr.ai.status, 'failed');
      assert.equal(resErr.ai.reason, expectedReason);
      assert.ok(resErr.ai_error_log);
      const logLine = await readFile(resErr.ai_error_log, 'utf8');
      assert.equal(logLine.includes(indepApiKey), false);
      assert.equal(logLine.includes(indepToken), false);
      assert.equal(logLine.includes(configuredControl), false);
      assert.equal(logLine.includes('invalid_request_error'), true);
      assert.equal(logLine.includes('bad_upstream_payload'), true);
      assert.equal(logLine.includes('upstream_diag_ok'), true);
      await rm(resErr.ai_error_log, { force: true });
    }

    // F3: Balanced-paren bare URLs and inline Markdown links across both JSON and SSE
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r4-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const reqLinks = makeRequest(['--provider', 'exa', '--search', 'f3-r4'], aiCfg, {
        aiEnabled: true,
      });

      // Bare URL controls and tampered cases
      currentCase = 'paren_bare_keep';
      const resBareOk = await searchService.search(reqLinks, aiCfg, bareSnippetFetch);
      assert.equal(resBareOk.ai.status, 'ok');
      assert.equal(resBareOk.ai_error_log, null);
      assert.equal(resBareOk.results[0]?.cleaned_snippet, 'See https://site.test/wiki/Foo_(Bar)');

      for (const badBare of [
        'paren_bare_mod_inside',
        'paren_bare_truncate',
        'paren_bare_mod_prefix',
      ] as const) {
        currentCase = badBare;
        const resBad = await searchService.search(reqLinks, aiCfg, bareSnippetFetch);
        assert.equal(resBad.ok, true);
        assert.equal(resBad.ai.status, 'failed');
        assert.equal(resBad.ai.reason, 'ai_invalid_output');
        assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
        assert.ok(resBad.ai_error_log);
        await rm(resBad.ai_error_log, { force: true });
      }

      // Markdown inline link with balanced parens controls and tampered cases
      currentCase = 'paren_md_keep';
      const resMdOk = await searchService.search(reqLinks, aiCfg, mdSnippetFetch);
      assert.equal(resMdOk.ai.status, 'ok');
      assert.equal(resMdOk.ai_error_log, null);
      assert.equal(resMdOk.results[0]?.cleaned_snippet, '[源](/wiki/Foo_(Bar)/v1)');

      for (const badMd of ['paren_md_mod_after', 'paren_md_mod_prefix'] as const) {
        currentCase = badMd;
        const resBad = await searchService.search(reqLinks, aiCfg, mdSnippetFetch);
        assert.equal(resBad.ok, true);
        assert.equal(resBad.ai.status, 'failed');
        assert.equal(resBad.ai.reason, 'ai_invalid_output');
        assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
        assert.ok(resBad.ai_error_log);
        await rm(resBad.ai_error_log, { force: true });
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Refactor5: F3 property tests for Markdown/URL link parser (report4 counterexamples + generated variants)', async () => {
  // 1. Report4 exact counterexamples: apostrophe bare/angle autolinks & multiline inline Markdown links
  const report4Pairs: readonly {
    label: string;
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      label: 'bare apostrophe URL',
      original: "See https://site.test/wiki/O'Brien for background notes.",
      valid: [
        "https://site.test/wiki/O'Brien",
        "See (https://site.test/wiki/O'Brien).",
        "见https://site.test/wiki/O'Brien，详情",
        "See <https://site.test/wiki/O'Brien>",
        'No links left after summary',
      ],
      tampered: [
        "See https://site.test/wiki/O'Neil",
        'See https://site.test/wiki/O',
        "See https://site.test/wiki/O'Brien's",
        "见https://site.test/wiki/O'Neil，详情",
      ],
    },
    {
      label: 'angle autolink apostrophe URL',
      original: "Ref <https://site.test/wiki/O'Brien> with extra context.",
      valid: ["<https://site.test/wiki/O'Brien>", "https://site.test/wiki/O'Brien"],
      tampered: [
        "<https://site.test/wiki/O'Neil>",
        '<https://site.test/wiki/O>',
        "<https://site.test/wiki/X'Brien>",
      ],
    },
    {
      label: 'multiline inline Markdown link',
      original: '[源](/wiki/Foo_(Bar)/v1) 附带较长背景说明文字',
      valid: [
        '[源](/wiki/Foo_(Bar)/v1)',
        '[源](\n/wiki/Foo_(Bar)/v1)',
        '[源](/wiki/Foo_(Bar)/v1\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v1)',
        "[源](\r\n  /wiki/Foo_(Bar)/v1\r\n  '标题')",
        '[源](</wiki/Foo_(Bar)/v1>\n(说明))',
        '[源](/wiki/Foo_\\(Bar\\)/v1)',
      ],
      tampered: [
        '[源](\n/wiki/Foo_(Bar)/v2)',
        '[源](/wiki/Foo_(Bar)/v2\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v2)',
        "[源](\r\n  /wiki/Foo_(Bar)/v2\r\n  '标题')",
        '[源](</wiki/Foo_(Bar)/v2>\n(说明))',
        '[源](/wiki/Foo_\\(Bar\\)/v2)',
        '![图](/wiki/Foo_(Bar)/v2)',
        '[a][r]\n\n[r]:\n  /wiki/Foo_(Bar)/v2',
        '<a href="/wiki/Foo_(Bar)/v2">源</a>',
      ],
    },
  ];

  for (const pair of report4Pairs) {
    for (const okText of pair.valid) {
      assert.equal(
        findNewlyAddedLink(pair.original, okText),
        undefined,
        `${pair.label} valid should pass: ${JSON.stringify(okText)}`,
      );
    }
    for (const badText of pair.tampered) {
      assert.ok(
        findNewlyAddedLink(pair.original, badText),
        `${pair.label} tampered must be rejected: ${JSON.stringify(badText)}`,
      );
    }
  }

  // 2. Property matrix: arbitrary URL shapes x Markdown/HTML/autolink wrappers x preserve vs tamper
  const baseTargets: readonly { orig: string; mutated: readonly string[] }[] = [
    {
      orig: "https://site.test/wiki/O'Brien",
      mutated: ["https://site.test/wiki/O'Neil", 'https://site.test/wiki/O'],
    },
    {
      orig: 'https://site.test/wiki/Foo_(Bar)/v1',
      mutated: [
        'https://site.test/wiki/Foo_(Baz)/v1',
        'https://site.test/wiki/Foo_(Bar)/v2',
        'https://site.test/wiki/Foo_',
      ],
    },
    {
      orig: 'https://site.test/a?x=1&reg=us&y=2#s1',
      mutated: ['https://site.test/a?x=1&reg=uk&y=2#s1', 'https://site.test/a?x=1&reg=us&y=3#s1'],
    },
    {
      orig: 'http://[::1]:8080/api/v1',
      mutated: ['http://[::1]:8080/api/v2', 'http://[::2]:8080/api/v1'],
    },
    {
      orig: '/wiki/Foo_(Bar)/v1',
      mutated: ['/wiki/Foo_(Bar)/v2', '/wiki/Foo_(Baz)/v1', '/wiki/Foo_'],
    },
  ];

  const wrappers: readonly {
    name: string;
    absoluteOnly?: boolean;
    wrap: (url: string) => string;
  }[] = [
    { name: 'bare', absoluteOnly: true, wrap: (u) => `See ${u} end` },
    { name: 'bare-paren', absoluteOnly: true, wrap: (u) => `See (${u}).` },
    { name: 'bare-cjk', absoluteOnly: true, wrap: (u) => `详见${u}，说明` },
    { name: 'bare-cjk-quote', absoluteOnly: true, wrap: (u) => `“${u}”` },
    { name: 'angle-autolink', absoluteOnly: true, wrap: (u) => `Ref <${u}> ok` },
    { name: 'inline', wrap: (u) => `[label](${u})` },
    { name: 'inline-nl-dest', wrap: (u) => `[label](\n  ${u}\n)` },
    { name: 'inline-nl-title', wrap: (u) => `[label](${u}\n"title")` },
    { name: 'inline-nl-label', wrap: (u) => `[la\nbel](${u})` },
    { name: 'inline-angle-dest', wrap: (u) => `[label](<${u}> 't')` },
    { name: 'image', wrap: (u) => `![alt](${u})` },
    { name: 'ref-link', wrap: (u) => `[label][r1]\n\n[r1]:\n  ${u}\n  "t"` },
    { name: 'unused-ref-def', wrap: (u) => `text\n\n[r1]: ${u}` },
    { name: 'blockquote-inline', wrap: (u) => `> [la\n> bel](${u})` },
    { name: 'list-inline', wrap: (u) => `- [label](${u})` },
    { name: 'table-inline', wrap: (u) => `| h |\n| --- |\n| [label](${u}) |` },
    { name: 'html-a', wrap: (u) => `<a href="${u}">link</a>` },
    { name: 'html-img-srcset', wrap: (u) => `<img srcset="${u} 2x">` },
    { name: 'html-div-bare', absoluteOnly: true, wrap: (u) => `<div>See ${u}</div>` },
    { name: 'codespan-bare', absoluteOnly: true, wrap: (u) => `code \`${u}\` end` },
  ];

  let checkedPairs = 0;
  for (const target of baseTargets) {
    const isAbsolute = /^[a-z][a-z0-9+.-]*:/iu.test(target.orig);
    const applicableWrappers = wrappers.filter((w) => !w.absoluteOnly || isAbsolute);
    for (const origWrap of applicableWrappers) {
      const origText = origWrap.wrap(target.orig);
      assert.ok(
        extractLinks(origText).includes(normalizeLinkTarget(target.orig)),
        `extractLinks must find ${target.orig} in ${origWrap.name}: ${JSON.stringify(origText)}`,
      );
      for (const cleanWrap of applicableWrappers) {
        // Property A: preserving exact target across any valid Markdown/HTML wrapper must pass
        const preserved = cleanWrap.wrap(target.orig);
        assert.equal(
          findNewlyAddedLink(origText, preserved),
          undefined,
          `preserve ${origWrap.name} -> ${cleanWrap.name} (${target.orig}) should pass`,
        );
        checkedPairs++;

        // Property B: mutating or truncating target under any wrapper must be rejected
        for (const mutated of target.mutated) {
          const tampered = cleanWrap.wrap(mutated);
          assert.ok(
            findNewlyAddedLink(origText, tampered),
            `tamper ${origWrap.name} -> ${cleanWrap.name} (${target.orig} -> ${mutated}) must fail`,
          );
          checkedPairs++;
        }
      }
    }
  }
  assert.ok(checkedPairs >= 1000, `expected broad property matrix, got ${checkedPairs}`);

  // 3. Edge cases: strict HTML entity decoding (don't corrupt &reg= in query) & CJK tail recursion
  assert.equal(
    normalizeLinkTarget('https://site.test/?a=1&reg=us&amp;y=2'),
    'https://site.test/?a=1&reg=us&y=2',
  );
  assert.ok(
    findNewlyAddedLink(
      "https://site.test/wiki/O'Brien，说明",
      "https://site.test/wiki/O'Brien，以及[新](/evil/v2)",
    ),
  );
  assert.ok(findNewlyAddedLink('看www.site.test/wiki/v1，详情', '看www.site.test/wiki/v2，详情'));
  assert.equal(
    findNewlyAddedLink('看www.site.test/wiki/v1，详情', 'www.site.test/wiki/v1'),
    undefined,
  );

  // 4. End-to-end JSON & SSE loopback check for all 14 report4 tampered cases + valid controls
  let responsePayload: string[] = [];
  let useSse = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const payload = JSON.stringify(responsePayload);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const mid = Math.max(1, Math.floor(payload.length / 2));
        const c1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, mid) } }],
        });
        const c2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(mid) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const makeFetch =
    (snippet: string): typeof fetch =>
    async () =>
      jsonResponse({
        results: [
          { url: 'https://example.com/a', title: 'Title A', highlights: [snippet] },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });

  const e2eScenarios: readonly {
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      original: "https://site.test/wiki/O'Brien 附带较长背景说明文字用于确保输出更短",
      valid: ["https://site.test/wiki/O'Brien"],
      tampered: ["https://site.test/wiki/O'Neil", 'https://site.test/wiki/O'],
    },
    {
      original: "<https://site.test/wiki/O'Brien> 附带较长背景说明文字用于确保输出更短",
      valid: ["<https://site.test/wiki/O'Brien>"],
      tampered: ["<https://site.test/wiki/O'Neil>", '<https://site.test/wiki/O>'],
    },
    {
      original: '[源](/wiki/Foo_(Bar)/v1) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](\n/wiki/Foo_(Bar)/v1)',
        '[源](/wiki/Foo_(Bar)/v1\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v1)',
      ],
      tampered: [
        '[源](\n/wiki/Foo_(Bar)/v2)',
        '[源](/wiki/Foo_(Bar)/v2\n"标题")',
        '[来\n源](/wiki/Foo_(Bar)/v2)',
      ],
    },
  ];

  try {
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r5-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f3-r5'], aiCfg, {
        aiEnabled: true,
      });

      for (const sc of e2eScenarios) {
        const fetchImpl = makeFetch(sc.original);
        for (const validOut of sc.valid) {
          responsePayload = [validOut, 'Clean C'];
          const resOk = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resOk.ai.status, 'ok');
          assert.equal(resOk.ai_error_log, null);
          assert.equal(resOk.results[0]?.cleaned_snippet, validOut);
        }
        for (const badOut of sc.tampered) {
          responsePayload = [badOut, 'Clean C'];
          const resBad = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resBad.ok, true);
          assert.equal(resBad.ai.status, 'failed');
          assert.equal(resBad.ai.reason, 'ai_invalid_output');
          assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
          assert.equal(resBad.results[1]?.cleaned_snippet, undefined);
          assert.ok(resBad.ai_error_log);
          await rm(resBad.ai_error_log, { force: true });
        }
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Refactor6: F3 context-aware link resolution, srcset, equivalent URLs, and F2 log label boundary', async () => {
  // 1. Report5 exact counterexamples (7 tampered pairs + 1 equivalent pair + negative control)
  const report5Pairs: readonly {
    label: string;
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      label: 'explicit http://www vs relative www.',
      original: '[源](http://www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](http://www.site.test/v1)',
        '<a href="http://www.site.test/v1">源</a>',
        'www.site.test/v1',
        '纯文本摘要无链接',
      ],
      tampered: [
        '[源](www.site.test/v1)',
        '<a href="www.site.test/v1">源</a>',
        '![图](www.site.test/v1)',
        '[源][r]\n\n[r]: www.site.test/v1',
        '<img srcset="www.site.test/v1 1x">',
      ],
    },
    {
      label: 'explicit relative www. vs http://www.',
      original: '[源](www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](www.site.test/v1)',
        '[源](./www.site.test/v1)',
        '<a href="www.site.test/v1">源</a>',
        '纯文本摘要无链接',
      ],
      tampered: [
        '[源](http://www.site.test/v1)',
        '<a href="http://www.site.test/v1">源</a>',
        'www.site.test/v1',
        '[源](/www.site.test/v1)',
      ],
    },
    {
      label: 'non-empty link vs empty link target',
      original: '[源](/article) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/article)', '<a href="/article">源</a>', '直接删掉链接的纯文本摘要'],
      tampered: [
        '[源]()',
        '[源](<>)',
        '[源](   )',
        '<a href="">源</a>',
        '<a href>源</a>',
        '<a href="   ">源</a>',
        '![图]()',
        '<img src="">',
        '[源][r]\n\n[r]: <>',
        '[源](#)',
        '[源](?a=1)',
      ],
    },
    {
      label: 'angle autolink literal HTML entities',
      original: '<https://site.test/?a=1&b=2> 附带较长背景说明文字用于确保输出更短',
      valid: [
        '<https://site.test/?a=1&b=2>',
        '[源](https://site.test/?a=1&b=2)',
        '[源](https://site.test/?a=1&amp;b=2)',
        '[源](https://site.test/?a=1&#38;b=2)',
        '<a href="https://site.test/?a=1&amp;b=2">源</a>',
      ],
      tampered: [
        '<https://site.test/?a=1&amp;b=2>',
        '<https://site.test/?a=1&#38;b=2>',
        'https://site.test/?a=1&amp;b=2',
        '<a href="https://site.test/?a=1&amp;amp;b=2">源</a>',
        '[源](https://site.test/?a=1&amp;amp;b=2)',
      ],
    },
    {
      label: 'HTML srcset URL containing internal comma',
      original: '<img srcset="/pic,a.png 1x"> 附带较长背景说明文字用于确保输出更短',
      valid: [
        '<img srcset="/pic,a.png 1x">',
        '<img srcset="/pic,a.png 2x">',
        '<img srcset="/pic&#44;a.png 1x">',
        '[源](/pic,a.png)',
        '删掉图片的纯文本摘要',
      ],
      tampered: [
        '<img srcset="/pic 1x">',
        '<img srcset="/pic,b.png 1x">',
        '<img srcset="/pic,a.png 1x, /evil.png 2x">',
        '<img srcset="a.png 1x">',
      ],
    },
    {
      label: 'equivalent percent-encoded relative path',
      original: '[源](</path a>) 附带较长背景说明文字用于确保输出更短',
      valid: [
        '[源](</path a>)',
        '[源](/path%20a)',
        '<a href="/path a">源</a>',
        '<a href="/path%20a">源</a>',
        '[源](/dir/../path%20a)',
      ],
      tampered: ['[源](/path%20b)', '[源](</path b>)', '[源](/path)', '[源]()'],
    },
  ];

  for (const pair of report5Pairs) {
    for (const okText of pair.valid) {
      assert.equal(
        findNewlyAddedLink(pair.original, okText),
        undefined,
        `${pair.label} valid should pass: ${JSON.stringify(okText)}`,
      );
    }
    for (const badText of pair.tampered) {
      assert.ok(
        findNewlyAddedLink(pair.original, badText),
        `${pair.label} tampered must be rejected: ${JSON.stringify(badText)}`,
      );
    }
  }

  // 2. WHATWG srcset parser & context-aware property matrix
  assert.deepEqual(parseSrcsetUrls('/pic,a.png 1x'), ['/pic,a.png']);
  assert.deepEqual(parseSrcsetUrls('/pic,a.png 1x, /pic,b.png 2x'), ['/pic,a.png', '/pic,b.png']);
  assert.deepEqual(parseSrcsetUrls('/pic,a.png, /pic,b.png'), ['/pic,a.png', '/pic,b.png']);
  assert.deepEqual(parseSrcsetUrls('/a.png,/b.png'), ['/a.png,/b.png']);
  assert.deepEqual(
    parseSrcsetUrls('https://cdn.test/w_400,h_300/a.png 1x, https://cdn.test/w_800,h_600/b.png 2x'),
    ['https://cdn.test/w_400,h_300/a.png', 'https://cdn.test/w_800,h_600/b.png'],
  );
  assert.deepEqual(parseSrcsetUrls('   , , '), []);

  // Equivalence classes: every rendering inside a class resolves identically in browsers,
  // while crossing between distinct classes MUST be rejected.
  const equivalenceClasses: readonly { name: string; forms: readonly string[] }[] = [
    {
      name: 'http-www',
      forms: [
        '[源](http://www.site.test/v1)',
        '<a href="http://www.site.test/v1">源</a>',
        '<http://www.site.test/v1>',
        'http://www.site.test/v1',
        'www.site.test/v1',
        '<img srcset="http://www.site.test/v1 1x">',
      ],
    },
    {
      name: 'https-www',
      forms: [
        '[源](https://www.site.test/v1)',
        '[源](https://WWW.SITE.TEST:443/v1)',
        '<a href="https://www.site.test/v1">源</a>',
        'https://www.site.test/v1',
        '`https://www.site.test/v1`',
      ],
    },
    {
      name: 'scheme-relative-www',
      forms: ['[源](//www.site.test/v1)', '<a href="//www.site.test/v1">源</a>'],
    },
    {
      name: 'relative-www',
      forms: [
        '[源](www.site.test/v1)',
        '[源](./www.site.test/v1)',
        '<a href="www.site.test/v1">源</a>',
        '![图](www.site.test/v1)',
        '[a][r]\n\n[r]: www.site.test/v1',
        '<img srcset="www.site.test/v1 1x">',
      ],
    },
    {
      name: 'root-relative-www',
      forms: ['[源](/www.site.test/v1)', '<a href="/www.site.test/v1">源</a>'],
    },
    {
      name: 'empty-target',
      forms: [
        '[源]()',
        '[源](<>)',
        '![图]()',
        '[a][r]\n\n[r]: <>',
        '<a href="">源</a>',
        '<a href>源</a>',
        '<img src="">',
      ],
    },
    {
      name: 'empty-hash',
      forms: ['[源](#)', '<a href="#">源</a>'],
    },
    {
      name: 'query-amp-decoded',
      forms: [
        '<https://site.test/?a=1&b=2>',
        'https://site.test/?a=1&b=2',
        '[源](https://site.test/?a=1&b=2)',
        '[源](https://site.test/?a=1&amp;b=2)',
        '<a href="https://site.test/?a=1&amp;b=2">源</a>',
      ],
    },
    {
      name: 'query-amp-literal',
      forms: [
        '<https://site.test/?a=1&amp;b=2>',
        'https://site.test/?a=1&amp;b=2',
        '[源](https://site.test/?a=1&amp;amp;b=2)',
        '<a href="https://site.test/?a=1&amp;amp;b=2">源</a>',
      ],
    },
    {
      name: 'srcset-comma-path',
      forms: [
        '<img srcset="/pic,a.png 1x">',
        '<img srcset="/pic&#44;a.png 2x">',
        '[源](/pic,a.png)',
        '<a href="/pic,a.png">源</a>',
      ],
    },
    {
      name: 'srcset-truncated-path',
      forms: ['<img srcset="/pic 1x">', '[源](/pic)', '<a href="/pic">源</a>'],
    },
    {
      name: 'space-encoded-path',
      forms: [
        '[源](</path a>)',
        '[源](/path%20a)',
        '<a href="/path a">源</a>',
        '<a href="/path%20a">源</a>',
        '<img srcset="/path%20a 1x">',
      ],
    },
    {
      name: 'unicode-encoded-path',
      forms: ['[源](/中文)', '[源](/%E4%B8%AD%E6%96%87)', '<a href="/中文">源</a>'],
    },
    {
      name: 'parent-dot-1',
      forms: ['[源](../a)', '<a href="../a">源</a>'],
    },
    {
      name: 'parent-dot-2',
      forms: ['[源](../../a)', '<a href="../../a">源</a>'],
    },
  ];

  let matrixChecks = 0;
  for (let i = 0; i < equivalenceClasses.length; i++) {
    const clsA = equivalenceClasses[i] as (typeof equivalenceClasses)[number];
    for (let j = 0; j < equivalenceClasses.length; j++) {
      const clsB = equivalenceClasses[j] as (typeof equivalenceClasses)[number];
      for (const formA of clsA.forms) {
        for (const formB of clsB.forms) {
          const added = findNewlyAddedLink(formA, formB);
          if (i === j) {
            assert.equal(
              added,
              undefined,
              `same-class ${clsA.name}: ${JSON.stringify(formA)} -> ${JSON.stringify(formB)} must pass`,
            );
          } else {
            assert.ok(
              added,
              `cross-class ${clsA.name} -> ${clsB.name}: ${JSON.stringify(formA)} -> ${JSON.stringify(formB)} must fail`,
            );
          }
          matrixChecks++;
        }
      }
    }
  }
  assert.ok(matrixChecks >= 2500, `expected broad equivalence matrix, got ${matrixChecks}`);

  // HTML tokenizer & Markdown/HTML divergence edge cases
  assert.equal(
    findNewlyAddedLink('[源](/article)', '<div data-href="/not-a-link">纯文本</div>'),
    undefined,
  );
  assert.equal(
    findNewlyAddedLink('[源](/article)', '<!-- <a href="/commented">x</a> --> 纯文本'),
    undefined,
  );
  assert.ok(findNewlyAddedLink('[源](/article)', '<a title="1 > 0" href="/evil">源</a>'));
  assert.ok(findNewlyAddedLink('[源](/article)', '<a\nhref="/evil">源</a>'));
  assert.ok(
    findNewlyAddedLink(
      '[源](https://site.test/?a=1&reg&b=2)',
      '<a href="https://site.test/?a=1&reg&b=2">源</a>',
    ),
  );
  assert.ok(
    findNewlyAddedLink('[源](https://site.test/a\\b)', '<a href="https://site.test/a\\b">源</a>'),
  );
  assert.equal(normalizeLinkTarget('www.site.test/v1', 'bare-autolink'), 'http://www.site.test/v1');
  assert.notEqual(normalizeLinkTarget('www.site.test/v1', 'markdown'), 'http://www.site.test/v1');

  // 3. End-to-end JSON & SSE loopback for all 7 Report5 tampered pairs, equivalent pair, and F2 short-secret label
  let responsePayload: string[] | { error: { message: string; type: string; code: string } } = [];
  let responseStatus = 200;
  let useSse = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (responseStatus !== 200 || !Array.isArray(responsePayload)) {
        res.writeHead(responseStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify(responsePayload));
        return;
      }
      const payload = JSON.stringify(responsePayload);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const mid = Math.max(1, Math.floor(payload.length / 2));
        const c1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, mid) } }],
        });
        const c2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(mid) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const makeFetch =
    (snippet: string): typeof fetch =>
    async () =>
      jsonResponse({
        results: [
          { url: 'https://example.com/a', title: 'Title A', highlights: [snippet] },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });

  const e2eScenarios: readonly {
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      original: '[源](http://www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](http://www.site.test/v1)'],
      tampered: ['[源](www.site.test/v1)', '<a href="www.site.test/v1">源</a>'],
    },
    {
      original: '[源](www.site.test/v1) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](www.site.test/v1)'],
      tampered: ['[源](http://www.site.test/v1)'],
    },
    {
      original: '[源](/article) 附带较长背景说明文字用于确保输出更短',
      valid: ['不含链接的摘要'],
      tampered: ['[源]()', '<a href="">源</a>'],
    },
    {
      original: '<https://site.test/?a=1&b=2> 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](https://site.test/?a=1&amp;b=2)'],
      tampered: ['<https://site.test/?a=1&amp;b=2>'],
    },
    {
      original: '<img srcset="/pic,a.png 1x"> 附带较长背景说明文字用于确保输出更短',
      valid: ['<img srcset="/pic,a.png 1x">'],
      tampered: ['<img srcset="/pic 1x">'],
    },
    {
      original: '[源](</path a>) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/path%20a)'],
      tampered: ['[源](/path%20b)'],
    },
  ];

  try {
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      responseStatus = 200;
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r6-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f3-r6'], aiCfg, {
        aiEnabled: true,
      });

      for (const sc of e2eScenarios) {
        const fetchImpl = makeFetch(sc.original);
        for (const validOut of sc.valid) {
          responsePayload = [validOut, 'Clean C'];
          const resOk = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resOk.ai.status, 'ok');
          assert.equal(resOk.ai_error_log, null);
          assert.equal(resOk.results[0]?.cleaned_snippet, validOut);
        }
        for (const badOut of sc.tampered) {
          responsePayload = [badOut, 'Clean C'];
          const resBad = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resBad.ok, true);
          assert.equal(resBad.ai.status, 'failed');
          assert.equal(resBad.ai.reason, 'ai_invalid_output');
          assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
          assert.equal(resBad.results[1]?.cleaned_snippet, undefined);
          assert.ok(resBad.ai_error_log);
          await rm(resBad.ai_error_log, { force: true });
        }
      }
    }

    // 4. F2 log label boundary: short unrelated provider secrets overlapping "ai-clean"
    // must not corrupt the fixed "ai-clean(...)" prefix while still redacting dynamic model/message.
    useSse = false;
    responseStatus = 400;
    responsePayload = {
      error: { message: 'upstream failed for token=secret-val-991', type: 'invalid', code: '400' },
    };
    for (const shortSecret of ['ai', 'a', 'cl', '-'] as const) {
      const cfg = allKeysConfig({
        PLATYPUS_TAVILY_API_KEY: shortSecret,
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r6-placeholder',
        PLATYPUS_AI_MODEL: 'qwen3_pro',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f2-label'], cfg, {
        aiEnabled: true,
      });
      const res = await searchService.search(req, cfg, makeFetch('plain text snippet'));
      assert.equal(res.ai.status, 'failed');
      assert.equal(res.ai.reason, 'ai_upstream_http_error');
      assert.ok(res.ai_error_log);
      const line = await readFile(res.ai_error_log, 'utf8');
      assert.match(line, /^\d{4}-\d{2}-\d{2}T.+ : ai-clean\(qwen3_pro\) : /u);
      assert.equal(line.includes('secret-val-991'), false);
      await rm(res.ai_error_log, { force: true });
    }

    // When the dynamic model name itself contains a secret, it is still redacted inside ai-clean(...)
    const secretInModelCfg = allKeysConfig({
      PLATYPUS_TAVILY_API_KEY: 'ai',
      PLATYPUS_AI_FORMAT: 'openai',
      PLATYPUS_AI_API_KEY: 'ai-key-r6-placeholder',
      PLATYPUS_AI_MODEL: 'my-ai-model',
      PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLATYPUS_AI_TIMEOUT: '10',
    });
    const reqModel = makeRequest(['--provider', 'exa', '--search', 'f2-model'], secretInModelCfg, {
      aiEnabled: true,
    });
    const resModel = await searchService.search(
      reqModel,
      secretInModelCfg,
      makeFetch('plain text snippet'),
    );
    assert.ok(resModel.ai_error_log);
    const modelLine = await readFile(resModel.ai_error_log, 'utf8');
    assert.match(modelLine, /^\d{4}-\d{2}-\d{2}T.+ : ai-clean\(my-\[REDACTED\]-model\) : /u);
    await rm(resModel.ai_error_log, { force: true });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// Refactor7: 报告 2.1/2.2 反例 + 以 marked 真实渲染为判据的差分属性测试。
// 差分判据：把原文与输出分别用 marked 渲染成 HTML，抽取 href/src/srcset 属性、
// 按 HTML 属性规则解码实体，再以 http/https 双基址解析成浏览器实际 URL 集合；
// 输出集合必须是原文集合的子集（无新增即视为合法清洗）。该判据与实现内部规范化完全独立。
function oracleResolveKey(decoded: string): string {
  const keys: string[] = [];
  for (const base of ['https://origin.test/docs/page', 'http://origin.test/docs/page'] as const) {
    const parsed = URL.parse(decoded, base);
    if (!parsed) return `invalid:${decoded}`;
    keys.push(parsed.href);
  }
  return keys.join('\u001f');
}

function oracleLinks(text: string): Set<string> {
  const html = marked.parse(text, { gfm: true, breaks: false, async: false });
  const found = new Set<string>();
  const attrRe = /([a-zA-Z_:][\w.:-]*)\s*=\s*"([^"]*)"/gu;
  let match: RegExpExecArray | null = attrRe.exec(html);
  while (match) {
    const name = (match[1] as string).toLowerCase();
    const value = match[2] as string;
    if (name === 'srcset') {
      for (const candidate of value.split(',')) {
        const url = candidate.trim().split(/\s+/u)[0];
        if (url) found.add(oracleResolveKey(decodeHTMLAttribute(url)));
      }
    } else if (name === 'href' || name === 'src') {
      found.add(oracleResolveKey(decodeHTMLAttribute(value)));
    }
    match = attrRe.exec(html);
  }
  return found;
}

function oraclePreserved(original: string, cleaned: string): boolean {
  const cleanedLinks = oracleLinks(cleaned);
  if (cleanedLinks.size === 0) return true;
  const origLinks = oracleLinks(original);
  for (const link of cleanedLinks) {
    if (!origLinks.has(link)) return false;
  }
  return true;
}

test('Refactor7: F3 whitespace/entity/port/GFM path boundaries and differential oracle', () => {
  // 1. 报告 2.1 四行：改址必须整批回退，等价写法必须准确回填（原文附较长说明确保输出更短）。
  const report21 = [
    {
      label: 'angle dest trailing space',
      original: '[源](</path >) 附带较长背景说明文字用于确保输出更短',
      tampered: ['[源](/path)'],
      equivalent: ['[源](/path%20)', '<a href="/path%20">源</a>', '<img srcset="/path%20 1x">'],
    },
    {
      label: 'angle dest leading space',
      original: '[源](< /path>) 附带较长背景说明文字用于确保输出更短',
      tampered: ['[源](/path)'],
      equivalent: ['[源](%20/path)'],
    },
    {
      label: 'html attr nbsp',
      original: '<a href="/doc&nbsp;">源</a> 附带较长背景说明文字用于确保输出更短',
      tampered: ['<a href="/doc">源</a>'],
      equivalent: ['<a href="/doc%C2%A0">源</a>'],
    },
    {
      label: 'ideographic space before close',
      original: '[源](/文档　) 附带较长背景说明文字用于确保输出更短',
      tampered: ['[源](/文档)'],
      equivalent: ['[源](/文档%E3%80%80)'],
    },
  ] as const;

  for (const row of report21) {
    for (const bad of row.tampered) {
      assert.ok(
        findNewlyAddedLink(row.original, bad),
        `${row.label}: tampered must be rejected: ${JSON.stringify(bad)}`,
      );
      assert.equal(
        oraclePreserved(row.original, bad),
        false,
        `${row.label}: oracle must agree tamper ${JSON.stringify(bad)}`,
      );
    }
    for (const ok of row.equivalent) {
      assert.equal(
        findNewlyAddedLink(row.original, ok),
        undefined,
        `${row.label}: equivalent must pass: ${JSON.stringify(ok)}`,
      );
      assert.equal(
        oraclePreserved(row.original, ok),
        true,
        `${row.label}: oracle must agree equivalent ${JSON.stringify(ok)}`,
      );
    }
  }

  // 2. 报告 2.2 方案相对端口：https 基址下 :443 等价，http 基址下不同，必须并列双基址区分。
  const srOriginal = '[源](//site.test:443/x) 附带较长背景说明文字用于确保输出更短';
  for (const bad of ['[源](//site.test/x)', '<a href="//site.test/x">源</a>']) {
    assert.ok(findNewlyAddedLink(srOriginal, bad), `scheme-relative tamper must reject: ${bad}`);
    assert.equal(
      oraclePreserved(srOriginal, bad),
      false,
      `oracle agrees scheme-relative tamper: ${bad}`,
    );
  }
  for (const ok of ['[源](//site.test:443/x)', '<a href="//site.test:443/x">源</a>']) {
    assert.equal(
      findNewlyAddedLink(srOriginal, ok),
      undefined,
      `scheme-relative same must pass: ${ok}`,
    );
  }
  assert.notEqual(
    normalizeLinkTarget('//site.test:443/x'),
    normalizeLinkTarget('//site.test/x'),
    'https-only base would collapse :443; dual base must keep them distinct',
  );

  // 3. 报告 2.2 GFM 裸链接全角括号：括号与其中字符是路径正文，不能被截断。
  const gfmOriginal = 'https://site.test/wiki/标题（上） 附带较长背景说明文字用于确保输出更短';
  assert.ok(
    findNewlyAddedLink(gfmOriginal, 'https://site.test/wiki/标题（下）'),
    'GFM fullwidth-paren path tamper must reject',
  );
  assert.equal(
    findNewlyAddedLink(gfmOriginal, 'https://site.test/wiki/标题（上）'),
    undefined,
    'GFM fullwidth-paren path preserved must pass',
  );

  // 4. 差分属性矩阵：等价类内部任意写法互等，跨类必须拒绝；并与 marked 渲染判据逐一比对。
  const forms = [
    '[源](</path >)',
    '[源](/path%20)',
    '[源](/path)',
    '[源]( /path)',
    '[源](/path )',
    '<a href="/path%20">源</a>',
    '<a href="/path">源</a>',
    '<img srcset="/path%20 1x">',
    '<img srcset="/path 1x">',
    '[源](< /path>)',
    '[源](%20/path)',
    '[源](/doc\u00a0)',
    '[源](/doc%C2%A0)',
    '<a href="/doc&nbsp;">源</a>',
    '<a href="/doc">源</a>',
    '[源](/文档\u3000)',
    '[源](/文档%E3%80%80)',
    '[源](/文档)',
    '<a href="/文档">源</a>',
    '[源](https://site.test/?a=1&b=2)',
    '[源](https://site.test/?a=1&amp;b=2)',
    '[源](https://site.test/?a=1&#38;b=2)',
    '<https://site.test/?a=1&b=2>',
    '<https://site.test/?a=1&amp;b=2>',
    'https://site.test/?a=1&b=2',
    '[源](//site.test:443/x)',
    '[源](//site.test/x)',
    '[源](//site.test:8443/x)',
    'https://site.test/wiki/标题（上）',
    'https://site.test/wiki/标题（下）',
    '<https://site.test/wiki/标题（上）>',
    '[源](/wiki/Foo_\\(Bar\\)/v1)',
    '[源](/wiki/Foo_(Bar)/v1)',
    '[源](/wiki/Foo_(Bar)/v2)',
    '[源](www.site.test/v1)',
    '[源](http://www.site.test/v1)',
    'www.site.test/v1',
    '[源](/path%2520)',
    '[源](/path%2520a)',
    '[源](#)',
    '[源](?a=1)',
    '[源](   )',
    '[源](<>)',
    '[源](/dir/../path%20a)',
    '[源](/dir/../path)',
    '[源](/a%2Fb)',
    '[源](/a/b)',
  ] as const;

  let oracleChecked = 0;
  for (const a of forms) {
    for (const b of forms) {
      const implPreserved = findNewlyAddedLink(a, b) === undefined;
      const truthPreserved = oraclePreserved(a, b);
      assert.equal(
        implPreserved,
        truthPreserved,
        `oracle disagreement: ${JSON.stringify(a)} -> ${JSON.stringify(b)} (impl=${implPreserved}, oracle=${truthPreserved})`,
      );
      oracleChecked++;
    }
  }
  assert.ok(oracleChecked >= 2000, `expected broad differential matrix, got ${oracleChecked}`);

  // 5. 定向回归：严格实体解码不得破坏 &reg= 等合法查询参数，IPv6 主机与反斜杠保持可比较。
  assert.equal(
    normalizeLinkTarget('https://site.test/?a=1&reg=us&amp;y=2'),
    'https://site.test/?a=1&reg=us&y=2',
  );
  assert.equal(
    findNewlyAddedLink(
      '[源](https://site.test/?a=1&reg=us&amp;y=2)',
      '[源](https://site.test/?a=1&reg=us&y=2)',
    ),
    undefined,
  );
  assert.ok(
    findNewlyAddedLink(
      '[源](https://site.test/?a=1&reg&b=2)',
      '<a href="https://site.test/?a=1&reg&b=2">源</a>',
    ),
    'markdown keeps &reg as literal, html attr decodes to ®, so cross-form must reject',
  );
  assert.equal(
    findNewlyAddedLink('http://[::1]:8080/api/v1', '<a href="http://[::1]:8080/api/v1">源</a>'),
    undefined,
  );
  assert.ok(findNewlyAddedLink('http://[::1]:8080/api/v1', 'http://[::1]:8080/api/v2'));
  assert.ok(
    findNewlyAddedLink('[源](https://site.test/a\\b)', '<a href="https://site.test/a\\b">源</a>'),
  );
});

test('Refactor7: F3 report 2.1/2.2 counterexamples end-to-end over JSON and SSE', async () => {
  // 复验要求：改址必须整批回退（ok=true, ai failed=ai_invalid_output，两条均无清洗字段，写脱敏日志）；
  // 等价写法必须准确回填（ai ok，日志 null，两条逐字回填）。覆盖 2.1 四行 + 2.2 端口与 GFM 路径。
  let responsePayload: string[] = [];
  let useSse = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const payload = JSON.stringify(responsePayload);
      if (useSse) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const mid = Math.max(1, Math.floor(payload.length / 2));
        const c1 = JSON.stringify({
          choices: [{ index: 0, delta: { role: 'assistant', content: payload.slice(0, mid) } }],
        });
        const c2 = JSON.stringify({
          choices: [{ index: 0, delta: { content: payload.slice(mid) }, finish_reason: 'stop' }],
        });
        res.end(`data: ${c1}\n\ndata: ${c2}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: payload }, finish_reason: 'stop' },
          ],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const makeFetch =
    (snippet: string): typeof fetch =>
    async () =>
      jsonResponse({
        results: [
          { url: 'https://example.com/a', title: 'Title A', highlights: [snippet] },
          { url: 'https://example.com/c', title: 'Title C', highlights: ['Raw noisy snippet C'] },
        ],
      });

  const scenarios: readonly {
    original: string;
    valid: readonly string[];
    tampered: readonly string[];
  }[] = [
    {
      original: '[源](</path >) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/path%20)', '<a href="/path%20">源</a>'],
      tampered: ['[源](/path)'],
    },
    {
      original: '[源](< /path>) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](%20/path)'],
      tampered: ['[源](/path)'],
    },
    {
      original: '<a href="/doc&nbsp;">源</a> 附带较长背景说明文字用于确保输出更短',
      valid: ['<a href="/doc%C2%A0">源</a>'],
      tampered: ['<a href="/doc">源</a>'],
    },
    {
      original: '[源](/文档　) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](/文档%E3%80%80)'],
      tampered: ['[源](/文档)'],
    },
    {
      original: '[源](//site.test:443/x) 附带较长背景说明文字用于确保输出更短',
      valid: ['[源](//site.test:443/x)'],
      tampered: ['[源](//site.test/x)'],
    },
    {
      original: 'https://site.test/wiki/标题（上） 附带较长背景说明文字用于确保输出更短',
      valid: ['https://site.test/wiki/标题（上）'],
      tampered: ['https://site.test/wiki/标题（下）'],
    },
  ];

  try {
    for (const streamFlag of ['false', 'true'] as const) {
      useSse = streamFlag === 'true';
      const aiCfg = allKeysConfig({
        PLATYPUS_AI_FORMAT: 'openai',
        PLATYPUS_AI_API_KEY: 'ai-key-r7-placeholder',
        PLATYPUS_AI_MODEL: 'mock-cleaner',
        PLATYPUS_AI_BASE_URL: `http://127.0.0.1:${port}/v1`,
        PLATYPUS_AI_STREAMBLE: streamFlag,
        PLATYPUS_AI_TIMEOUT: '10',
      });
      const req = makeRequest(['--provider', 'exa', '--search', 'f3-r7'], aiCfg, {
        aiEnabled: true,
      });

      for (const sc of scenarios) {
        const fetchImpl = makeFetch(sc.original);
        for (const validOut of sc.valid) {
          responsePayload = [validOut, 'Clean C'];
          const resOk = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resOk.ok, true);
          assert.equal(resOk.ai.status, 'ok');
          assert.equal(resOk.ai.reason, null);
          assert.equal(resOk.ai_error_log, null);
          assert.equal(resOk.results[0]?.cleaned_snippet, validOut);
          assert.equal(resOk.results[1]?.cleaned_snippet, 'Clean C');
        }
        for (const badOut of sc.tampered) {
          responsePayload = [badOut, 'Clean C'];
          const resBad = await searchService.search(req, aiCfg, fetchImpl);
          assert.equal(resBad.ok, true);
          assert.equal(resBad.ai.status, 'failed');
          assert.equal(resBad.ai.reason, 'ai_invalid_output');
          assert.equal(resBad.results[0]?.cleaned_snippet, undefined);
          assert.equal(resBad.results[1]?.cleaned_snippet, undefined);
          assert.ok(resBad.ai_error_log);
          const line = await readFile(resBad.ai_error_log, 'utf8');
          assert.equal(line.includes(badOut), false);
          assert.equal(line.split('\n').filter(Boolean).length, 1);
          await rm(resBad.ai_error_log, { force: true });
        }
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
