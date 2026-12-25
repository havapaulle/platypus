import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSearch } from './options.js';
import { plan } from './plan.js';
import { canonical, collect, counters, fuse } from './results.js';
import { unified } from './run.js';

function search(args: string[], config: Record<string, string> = {}) {
  return parseSearch(['--search', '123', ...args], (key) => config[key], '2026-01-01');
}

test('priority and fusion use the same six channels but independent configuration', () => {
  const settings = {
    PLATYPUS_PRIORITY: '{"anysearch":20,"exa":10}',
    PLATYPUS_RRF_COEFFICIENTS: '{"exa":1.5}',
  };
  const priority = search([], settings);
  const all = search(['--provider', 'all'], settings);
  assert.equal(priority.names[0], 'anysearch');
  assert.equal(all.names.length, 6);
  assert.deepEqual(new Set(priority.names), new Set(all.names));
  assert.equal(plan('exa', priority).coefficient, 1);
  assert.equal(plan('exa', all).coefficient, 1.5);
  assert.throws(() => search([], { PLATYPUS_PRIORITY: '{"jina":5}' }));
  assert.throws(() => search(['--provider', 'all'], { PLATYPUS_RRF_COEFFICIENTS: '{"exa":0}' }));
});

test('preflight rejects unsupported modes, incompatible filters, and ambiguous paths', () => {
  for (const args of [
    ['--provider', 'ollama'],
    ['--provider', 'exa,exa'],
    ['--provider', 'exa,tavily', '--topic', 'news'],
    ['--topic', 'news'],
    ['--max_per_host', '0'],
    ['--limit', '51'],
    ['--include_domains', '[""]'],
    ['--include_domains', '["https://github.io"]'],
    ['--include_domains', '["*.github.io"]'],
    ['--include_domains', '["github.io:443"]'],
    ['--include_domains', '["bad_host.io"]'],
    ['--include_domains', '["docs.example.com"]', '--exclude_domains', '["example.com"]'],
    ['--site_path', 'example.com/docs', '--include_domains', '["sub.example.com"]'],
    ['--after', '2025-02-29'],
    ['--before', '0001-01-01'],
    ['--after', '9999-12-31'],
    ['--after', '2026-03-01', '--before', '2026-03-02'],
  ])
    assert.throws(() => search(args), args.join(' '));
  for (const path of [
    'https://example.com/a',
    '*.example.com/a',
    'example.com:80/a',
    'example.com/%2E./a',
    'example.com/x?q',
  ])
    assert.throws(() => search(['--site_path', path]));
});

test('single-provider merge preserves nested native parameters, rejects generated keys', () => {
  const exa = search(['--provider', 'exa', '--contents', '{"text":true}', '--custom', '[1,2]']);
  assert.deepEqual(plan('exa', exa).params, {
    query: '123',
    numResults: 5,
    contents: { text: true },
    custom: [1, 2],
  });
  assert.throws(() => plan('exa', search(['--provider', 'exa', '--numResults', '2'])), /冲突/u);
  assert.equal(
    plan('tavily', search(['--provider', 'tavily', '--topic', 'news'])).params.topic,
    'news',
  );
});

test('one day across leap year, native boundaries and finite sentinels', () => {
  const s = search(['--after', '2024-02-28', '--before', '2024-03-01']);
  assert.deepEqual(plan('brave', s).time, { freshness: '2024-02-29to2024-02-29' });
  assert.equal(plan('perplexity', s).params.search_before_date_filter, '03/01/2024');
  assert.equal(plan('exa', s).params.endPublishedDate, '2024-02-29T23:59:59.999Z');
  assert.equal(plan('keenable', s).params.published_after, '2024-02-29');
  assert.equal(plan('tavily', s).params.start_date, '2024-02-28');
  assert.equal(plan('brave', search(['--after', '2026-01-01'])).time, null);
  assert.throws(() => plan('brave', search(['--provider', 'brave', '--before', '1970-01-01'])));
  assert.equal(
    collect(plan('exa', s), s, { results: [{ url: 'https://example.com' }] }, counters()).length,
    1,
  );
});

test('AnySearch requires a UTC-comparable day; rejects business errors', () => {
  const s = search(['--after', '2024-02-28', '--before', '2024-03-01']);
  const p = plan('anysearch', s);
  const stats = counters();
  const results = [
    '2024-02-29',
    'yesterday',
    '2024-02-29T00:30:00+01:00',
    '2024-03-01T00:30:00+01:00',
  ].map((published_at) => ({ published_at, url: 'https://example.com' }));
  const votes = collect(p, s, { code: 0, data: { results } }, stats);
  assert.deepEqual(
    votes.map((v) => v.source_rank),
    [4],
  );
  assert.deepEqual(stats.dropped_by_reason, { unknown_date: 2, outside_dates: 1 });
  assert.throws(() => collect(p, s, { code: 1, data: { results } }, counters()));
});

test('exact site path, URL case and Unicode text apply to the displayed source', () => {
  const s = search([
    '--site_path',
    'BÜCHER.de./docs/',
    '--url_contains',
    '?q=X',
    '--title_contains',
    'Café & tea',
    '--snippet_max_chars',
    '2',
  ]);
  const results = [
    'bücher.de/docs?q=X',
    'bücher.de/docs/a?q=X',
    'bücher.de/docs-old?q=X',
    'bücher.de/docs%2Fa?q=X',
    'bücher.de/docs?q=x',
    'www.bücher.de/docs?q=X',
  ].map((hostPath) => ({
    url: `https://${hostPath}`,
    title: '<b>CAFE\u0301  &amp; Tea</b>',
    content: '🙂茶!',
  }));
  const votes = collect(plan('tavily', s), s, { results }, counters());
  assert.deepEqual(
    votes.map((v) => v.source_rank),
    [1, 2],
  );
  assert.equal(votes[0]?.data.title, '<b>CAFÉ & Tea</b>');
  assert.equal(votes[0]?.data.snippet, '🙂茶');
  assert.equal(votes[0]?.data.truncated, true);
});

test('only the earliest eligible vote counts, then global host cap before limit', () => {
  const s = search([
    '--provider',
    'exa,tavily',
    '--limit',
    '2',
    '--max_per_host',
    '1',
    '--title_contains',
    'match',
    '--include_domains',
    '["example.com"]',
    '--exclude_domains',
    '["ads.example.com"]',
  ]);
  const stats = { exa: counters(), tavily: counters() };
  const row = (path: string) => ({ url: `https://${path}`, title: 'match' });
  const exa = collect(
    plan('exa', s),
    s,
    {
      results: [
        { ...row('example.com/a'), title: '' },
        row('example.com/a?utm_source=x'),
        row('example.com/a#note'),
        row('ads.example.com'),
      ],
    },
    stats.exa,
  );
  const tavily = collect(
    plan('tavily', s),
    s,
    {
      results: [
        row('example.com/b'),
        row('example.com/a'),
        row('badexample.com'),
        row('www.example.com'),
      ],
    },
    stats.tavily,
  );
  const { results } = fuse(s, [...exa, ...tavily], stats);
  assert.equal(results[0]?.score, 2 / 62);
  assert.deepEqual(results[0]?.source_ranks, { exa: 2, tavily: 2 });
  assert.equal(results[1]?.url, 'https://www.example.com/');
  assert.equal(stats.exa.duplicates, 1);
  assert.deepEqual(stats.exa.dropped_by_reason, { missing_title: 1, exclude_domains: 1 });
  assert.deepEqual(stats.tavily.dropped_by_reason, { include_domains: 1, max_per_host: 1 });
});

test('canonical URLs retain signed queries and hash routes', () => {
  const key = (path: string) => canonical(new URL(`https://EXAMPLE.COM:443/${path}`));
  assert.equal(key('x?utm_source=1&z=a%20b#anchor'), key('x?z=a%20b'));
  for (const path of ['x/', 'X', 'x#/a', 'x#!/a', 'x?sig=1&utm_source=1'])
    assert.notEqual(key(path), key('x'));
  assert.notEqual(key('x?sig=1&utm_source=1'), key('x?sig=1'));
});

test('no configured providers produces structured failure without sending requests', async () => {
  const result = await unified(['--search', 'x', '--provider', 'all'], () => undefined, 1000);
  const data = JSON.parse(result.rawResponse);
  assert.equal(result.ok, false);
  assert.equal(data.shortfall, 5);
  assert.deepEqual(data.failures, []);
  assert.equal(data.skipped.length, 6);
  for (const item of data.skipped) {
    assert.equal(item.reason, 'not_configured');
  }
  for (const p of Object.values<{ reason: string; requested: number }>(data.providers)) {
    assert.equal(p.reason, 'not_configured');
    assert.equal(p.requested, 0);
  }
});

test('equal priority randomizes the first choice and the fallback order', (t) => {
  const names = search(['--provider', 'all']).names;
  let draw = 0;
  const random = t.mock.method(Math, 'random', () => ++draw / 10);
  assert.deepEqual(search([]).names, names);
  random.mock.mockImplementation(() => --draw / 10);
  assert.deepEqual(search([]).names, [...names].reverse());
  assert.deepEqual(search(['--provider', 'all']).names, names);
});

test('partial priority defaults to one and blank priority uses defaults', () => {
  for (const value of ['', '   ']) {
    assert.equal(search([], { PLATYPUS_PRIORITY: value }).names.length, 6);
  }
  const { names } = search([], { PLATYPUS_PRIORITY: '{"tavily":2,"brave":0.5}' });
  assert.equal(names[0], 'tavily');
  assert.equal(names.at(-1), 'brave');
});

test('title_contains keeps literal angle brackets and rejects different type arguments', () => {
  const results = ['List<T>', 'Vector<int>   API', 'vector<float> API', 'vector API'].map(
    (title, i) => ({ title, url: `https://example.com/${i}` }),
  );
  for (const [term, title] of [
    ['<T>', 'List<T>'],
    ['vector<INT> api', 'Vector<int> API'],
  ] as const) {
    const s = search(['--title_contains', term]);
    const votes = collect(plan('exa', s), s, { results }, counters());
    assert.deepEqual(
      votes.map((vote) => vote.data.title),
      [title],
    );
  }
});

function configured(name: string) {
  if (name === 'PLATYPUS_PRIORITY') return '{"exa":10,"anysearch":9,"keenable":8,"tavily":7}';
  if (name.endsWith('_API_KEY')) return 'local-test';
}

const hit = { url: 'https://example.com/', title: 'Example' };

test('priority retries HTTP 200 business errors and broken JSON until an adapter succeeds', async (t) => {
  const responses = [
    Response.json({ error: 'quota_exceeded', results: [] }),
    Response.json({
      code: 1,
      request_id: 'req-as-1',
      message: 'SECRET_ANYSEARCH_BODY_NEVER_EXPOSE',
      data: { results: [] },
    }),
    new Response('{'),
    Response.json({ results: [hit] }),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const result = await unified(['--search', 'x'], configured, 1000);
  const data = JSON.parse(result.rawResponse);
  assert.equal(result.ok, true);
  assert.equal(data.used_provider, 'tavily');
  assert.equal(data.results.length, 1);
  assert.equal(result.rawResponse.includes('SECRET_ANYSEARCH_BODY_NEVER_EXPOSE'), false);
  assert.deepEqual(data.failures, [
    {
      provider: 'exa',
      kind: 'upstream_error',
      http_status: 200,
      reason: 'upstream_error: quota_exceeded',
    },
    {
      provider: 'anysearch',
      kind: 'upstream_error',
      http_status: 200,
      reason: 'upstream_error (code=1); request_id=req-as-1',
    },
    {
      provider: 'keenable',
      kind: 'invalid_json',
      http_status: 200,
      reason: 'invalid_json',
    },
  ]);
  assert.equal(data.providers.exa.status, 'failed');
  assert.equal(data.providers.exa.http_status, 200);
  assert.equal(data.providers.exa.reason, 'upstream_error: quota_exceeded');
  assert.equal(data.providers.anysearch.reason, 'upstream_error (code=1); request_id=req-as-1');
  assert.equal(data.providers.keenable.reason, 'invalid_json');
  assert.equal(data.providers.brave.requested, 0);
  assert.deepEqual(
    data.skipped.map((item: { provider: string; reason: string }) => item.reason),
    ['not_needed', 'not_needed'],
  );
});

test('valid empty and filtered lists succeed without fallback', async (t) => {
  const responses = [[], [hit]];
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ results: responses.shift() }),
  );
  for (const received of [0, 1]) {
    const result = await unified(['--search', 'x', '--title_contains', 'absent'], configured, 1000);
    const data = JSON.parse(result.rawResponse);
    assert.equal(result.ok, true);
    assert.equal(data.used_provider, 'exa');
    assert.equal(data.providers.exa.received, received);
    assert.equal(data.results.length, 0);
  }
  assert.equal(request.mock.callCount(), 2);
});

test('fusion uses adapter success for partial and total HTTP 200 failures', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url: string) =>
    Response.json(url.includes('exa.ai') ? { error: true } : { results: [] }),
  );
  const args = ['--search', 'x', '--provider', 'exa,tavily'];
  const result = await unified(args, configured, 1000);
  const { providers } = JSON.parse(result.rawResponse);
  assert.equal(result.ok, true);
  assert.equal(providers.exa.status, 'failed');
  assert.equal(providers.tavily.status, 'ok');
  request.mock.mockImplementation(async () => new Response('{'));
  assert.equal((await unified(args, configured, 1000)).ok, false);
});

test('all skips only Brave outside its date range and isolates missing configuration', async (t) => {
  // Three endpoints are fixed; intercept only transport, not request building or response parsing.
  const request = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const results = [{ ...hit, published_at: '9999-01-01T00:00:00Z' }];
    return Response.json(
      url.includes('anysearch.com') ? { code: 0, data: { results } } : { results },
    );
  });
  const today = new Date().toISOString().slice(0, 10);
  const args = ['--search', 'x', '--provider', 'all', '--after', today];
  const result = await unified(args, configured, 1000);
  const { providers, results } = JSON.parse(result.rawResponse);
  assert.equal(result.ok, true);
  assert.equal(request.mock.callCount(), 5);
  assert.equal(providers.brave.reason, 'brave_date_range');
  assert.equal(providers.brave.requested, 0);
  assert.equal(results[0].providers.length, 5);
  const missing = await unified(
    args,
    (name) => (name.includes('BRAVE') ? undefined : configured(name)),
    1000,
  );
  assert.equal(missing.ok, true);
  assert.equal(JSON.parse(missing.rawResponse).providers.brave.reason, 'not_configured');
  assert.equal(request.mock.callCount(), 10);
});

test('shared hosting and public-suffix domains work in include_domains, exclude_domains, and site_path', () => {
  const included = search([
    '--include_domains',
    '["github.io","readthedocs.io"]',
    '--exclude_domains',
    '["spam.github.io"]',
  ]);
  assert.deepEqual(included.include, ['github.io', 'readthedocs.io']);
  assert.deepEqual(included.exclude, ['spam.github.io']);
  assert.deepEqual(plan('tavily', included).params.include_domains, [
    'github.io',
    'readthedocs.io',
  ]);
  const includeStats = counters();
  const includeVotes = collect(
    plan('tavily', included),
    included,
    {
      results: [
        { url: 'https://foo.github.io/guide', title: 'Foo' },
        { url: 'https://github.io/', title: 'GitHub Pages' },
        { url: 'https://requests.readthedocs.io/en/latest/', title: 'Requests' },
        { url: 'https://spam.github.io/ad', title: 'Spam' },
        { url: 'https://example.com/', title: 'Other' },
      ],
    },
    includeStats,
  );
  assert.deepEqual(
    includeVotes.map((v) => v.source_rank),
    [1, 2, 3],
  );
  assert.deepEqual(includeStats.dropped_by_reason, {
    exclude_domains: 1,
    include_domains: 1,
  });

  const site = search(['--site_path', 'github.io/docs/']);
  assert.deepEqual(site.site, { host: 'github.io', path: '/docs' });
  assert.deepEqual(plan('exa', site).params.includeDomains, ['github.io']);
  const siteStats = counters();
  const siteVotes = collect(
    plan('exa', site),
    site,
    {
      results: [
        { url: 'https://github.io/docs/start', title: 'Start' },
        { url: 'https://foo.github.io/docs/start', title: 'Subdomain' },
        { url: 'https://github.io/other', title: 'Other Path' },
      ],
    },
    siteStats,
  );
  assert.deepEqual(
    siteVotes.map((v) => v.source_rank),
    [1],
  );
  assert.deepEqual(siteStats.dropped_by_reason, { site_path: 2 });

  const excluded = search(['--exclude_domains', '["github.io","readthedocs.io"]']);
  assert.deepEqual(excluded.exclude, ['github.io', 'readthedocs.io']);
  const excludeStats = counters();
  const excludeVotes = collect(
    plan('keenable', excluded),
    excluded,
    {
      results: [
        { url: 'https://foo.github.io/blog', title: 'Pages' },
        { url: 'https://requests.readthedocs.io/en/latest/', title: 'RTD' },
        { url: 'https://example.com/', title: 'Keep' },
      ],
    },
    excludeStats,
  );
  assert.deepEqual(
    excludeVotes.map((v) => v.source_rank),
    [3],
  );
  assert.deepEqual(excludeStats.dropped_by_reason, { exclude_domains: 2 });
});

test('fusion surfaces partial and total failures with provider and safe reason', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('exa.ai')) {
      return Response.json({ error: { message: 'rate limit exceeded' } }, { status: 429 });
    }
    if (url.includes('tavily.com')) {
      return Response.json({ results: [hit] });
    }
    return Response.json({ results: [] });
  });
  const partial = await unified(['--search', 'x', '--provider', 'exa,tavily'], configured, 1000);
  const partialData = JSON.parse(partial.rawResponse);
  assert.equal(partial.ok, true);
  assert.equal(partialData.results.length, 1);
  assert.deepEqual(partialData.failures, [
    {
      provider: 'exa',
      kind: 'http_error',
      http_status: 429,
      reason: 'HTTP 429: rate limit exceeded',
    },
  ]);
  assert.deepEqual(partialData.skipped, []);

  request.mock.mockImplementation(async (url: string) => {
    if (url.includes('exa.ai')) {
      return Response.json({ error: 'service unavailable' }, { status: 503 });
    }
    const err = new TypeError('fetch failed') as TypeError & { cause?: { code: string } };
    err.cause = { code: 'ECONNREFUSED' };
    throw err;
  });
  const allFailed = await unified(['--search', 'x', '--provider', 'exa,tavily'], configured, 1000);
  const allFailedData = JSON.parse(allFailed.rawResponse);
  assert.equal(allFailed.ok, false);
  assert.equal(allFailedData.results.length, 0);
  assert.deepEqual(allFailedData.failures, [
    {
      provider: 'exa',
      kind: 'http_error',
      http_status: 503,
      reason: 'HTTP 503: service unavailable',
    },
    {
      provider: 'tavily',
      kind: 'network_error',
      http_status: null,
      reason: 'network_error: ECONNREFUSED',
    },
  ]);
  assert.deepEqual(allFailedData.skipped, []);
});

test('single mode distinguishes failed from skipped and propagates exact failure reason', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ detail: { error: 'invalid api key' } }, { status: 401 }),
  );
  const failed = await unified(['--search', 'x', '--provider', 'tavily'], configured, 1000);
  const failedData = JSON.parse(failed.rawResponse);
  assert.equal(failed.ok, false);
  assert.deepEqual(failedData.failures, [
    {
      provider: 'tavily',
      kind: 'http_error',
      http_status: 401,
      reason: 'HTTP 401: invalid api key',
    },
  ]);
  assert.deepEqual(failedData.skipped, []);

  const unconfigured = await unified(
    ['--search', 'x', '--provider', 'tavily'],
    () => undefined,
    1000,
  );
  const unconfiguredData = JSON.parse(unconfigured.rawResponse);
  assert.equal(unconfigured.ok, false);
  assert.deepEqual(unconfiguredData.failures, []);
  assert.deepEqual(unconfiguredData.skipped, [{ provider: 'tavily', reason: 'not_configured' }]);
});

test('failure reasons redact secrets and never read AnySearch or Keenable error bodies', async (t) => {
  const secretKey = 'super-secret-test-key-98765';
  const withSecret = (name: string) => (name.endsWith('_API_KEY') ? secretKey : configured(name));

  let anysearchBodyRead = false;
  let keenableBodyRead = false;
  let anysearchBodyCancelled = false;
  let keenableBodyCancelled = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('anysearch.com')) {
      const stream = new ReadableStream(
        {
          pull(controller) {
            anysearchBodyRead = true;
            controller.enqueue(new TextEncoder().encode('{"error":"SECRET_ANYSEARCH_402"}'));
            controller.close();
          },
          cancel() {
            anysearchBodyCancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, {
        status: 402,
        headers: { 'X-Request-ID': 'as-req-402' },
      });
    }
    if (url.includes('keenable.ai')) {
      const stream = new ReadableStream(
        {
          pull(controller) {
            keenableBodyRead = true;
            controller.enqueue(new TextEncoder().encode('{"error":"SECRET_KEENABLE_402"}'));
            controller.close();
          },
          cancel() {
            keenableBodyCancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, {
        status: 402,
        headers: { 'X-Request-Id': 'kn-req-402' },
      });
    }
    if (url.includes('exa.ai')) {
      return Response.json(
        { error: `Invalid key ${secretKey} with Bearer tok_abc12345` },
        { status: 401 },
      );
    }
    if (url.includes('tavily.com')) {
      return new Response(null, { status: 302, headers: { Location: 'https://evil.example/x' } });
    }
    return Response.json({ results: [hit] });
  });

  const result = await unified(
    ['--search', 'x', '--provider', 'anysearch,keenable,exa,tavily,perplexity'],
    withSecret,
    1000,
  );
  const data = JSON.parse(result.rawResponse);
  assert.equal(result.ok, true);
  assert.equal(anysearchBodyRead, false);
  assert.equal(keenableBodyRead, false);
  assert.equal(anysearchBodyCancelled, true);
  assert.equal(keenableBodyCancelled, true);
  assert.equal(result.rawResponse.includes('SECRET_ANYSEARCH_402'), false);
  assert.equal(result.rawResponse.includes('SECRET_KEENABLE_402'), false);
  assert.equal(result.rawResponse.includes(secretKey), false);
  assert.equal(result.rawResponse.includes('tok_abc12345'), false);
  assert.equal(result.rawResponse.includes('evil.example'), false);
  assert.deepEqual(data.failures, [
    {
      provider: 'anysearch',
      kind: 'http_error',
      http_status: 402,
      reason: 'HTTP 402; request_id=as-req-402',
    },
    {
      provider: 'keenable',
      kind: 'http_error',
      http_status: 402,
      reason: 'HTTP 402; request_id=kn-req-402',
    },
    {
      provider: 'exa',
      kind: 'http_error',
      http_status: 401,
      reason: 'HTTP 401: Invalid key [REDACTED] with Bearer [REDACTED]',
    },
    {
      provider: 'tavily',
      kind: 'http_error',
      http_status: 302,
      reason: 'HTTP 302 (redirect not followed)',
    },
  ]);
});

test('timeout and skipped date-range are separated cleanly in failures and skipped', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('exa.ai')) {
      await new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }
    return Response.json({ results: [hit] });
  });
  const today = new Date().toISOString().slice(0, 10);
  const result = await unified(
    ['--search', 'x', '--provider', 'exa,tavily,brave', '--after', today],
    configured,
    50,
  );
  const data = JSON.parse(result.rawResponse);
  assert.equal(result.ok, true);
  assert.deepEqual(data.failures, [
    {
      provider: 'exa',
      kind: 'timeout',
      http_status: null,
      reason: 'timeout (50ms)',
    },
  ]);
  assert.deepEqual(data.skipped, [{ provider: 'brave', reason: 'brave_date_range' }]);
});
