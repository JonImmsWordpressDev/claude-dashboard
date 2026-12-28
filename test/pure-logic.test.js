'use strict';
const test = require('node:test');
const assert = require('node:assert');

const { canonicalize, worktreeRoot, encodeProjectDir } = require('../lib/paths');
const { titleCase, displayBase } = require('../lib/names');
const { parsePorcelainV2, statusArgs, findGitDir, parentDir } = require('../lib/gitstatus');
const { activityBuckets } = require('../lib/history');

test('canonicalize strips trailing slash', () => {
  assert.equal(canonicalize('/a/b/'), '/a/b');
  assert.equal(canonicalize('/a/b'), '/a/b');
});

test('worktreeRoot folds .claude/worktrees paths into the repo root', () => {
  const r = worktreeRoot('/Users/x/Local Sites/stratawp/strataWP/.claude/worktrees/clever-bohr-7a38e0');
  assert.equal(r.root, '/Users/x/Local Sites/stratawp/strataWP');
  assert.equal(r.worktree, 'clever-bohr-7a38e0');
});

test('worktreeRoot passes normal paths through', () => {
  const r = worktreeRoot('/Users/x/AI Projects');
  assert.equal(r.root, '/Users/x/AI Projects');
  assert.equal(r.worktree, null);
});

test('worktreeRoot does not match a project literally named worktrees', () => {
  const r = worktreeRoot('/Users/x/worktrees/foo');
  assert.equal(r.root, '/Users/x/worktrees/foo');
  assert.equal(r.worktree, null);
});

test('encodeProjectDir matches Claude dir naming (slash, dot, space -> dash)', () => {
  assert.equal(encodeProjectDir('/Users/alex/AI Projects'), '-Users-alex-AI-Projects');
  assert.equal(
    encodeProjectDir('/Users/alex/Local Sites/north-ave'),
    '-Users-alex-Local-Sites-north-ave'
  );
});

test('encodeProjectDir turns every non-alphanumeric character into a dash', () => {
  assert.equal(encodeProjectDir('/home/alex/claude_dashboard'), '-home-alex-claude-dashboard');
  assert.equal(encodeProjectDir('/home/alex/my-app@2'), '-home-alex-my-app-2');
  assert.equal(encodeProjectDir('/home/alex/repo+x'), '-home-alex-repo-x');
  assert.equal(encodeProjectDir('/home/alex/Café'), '-home-alex-Caf-');
});

test('displayBase walks up past generic WP scaffolding segments', () => {
  assert.equal(displayBase('/Users/x/Local Sites/jonimms/app/public'), 'jonimms');
  assert.equal(displayBase('/Users/x/Local Sites/north-ave'), 'north-ave');
});

test('titleCase keeps intentional casing, cleans dashes', () => {
  assert.equal(titleCase('north-ave'), 'North Ave');
  assert.equal(titleCase('strataWP'), 'strataWP'); // interior caps preserved
  assert.equal(titleCase('buildertrend_ideas'), 'Buildertrend Ideas');
});

test('parsePorcelainV2 extracts branch, ahead/behind, dirty, untracked', () => {
  const out = parsePorcelainV2([
    '# branch.oid abc123',
    '# branch.head main',
    '# branch.upstream origin/main',
    '# branch.ab +2 -1',
    '1 .M N... 100644 100644 100644 x y file.txt',
    '2 R. N... 100644 100644 100644 x y R100 new.txt\told.txt',
    '? untracked.txt',
    '? another.txt',
    '',
  ].join('\n'));
  assert.equal(out.branch, 'main');
  assert.equal(out.ahead, 2);
  assert.equal(out.behind, 1);
  assert.equal(out.dirty, 2);
  assert.equal(out.untracked, 2);
});

test('statusArgs runs status without optional locks, so polling never takes index.lock', () => {
  assert.deepEqual(statusArgs('/a b/repo'), ['--no-optional-locks', '-C', '/a b/repo', 'status', '--porcelain=v2', '--branch']);
});

test('parsePorcelainV2 handles no upstream (ahead/behind null)', () => {
  const out = parsePorcelainV2('# branch.oid abc\n# branch.head master\n');
  assert.equal(out.branch, 'master');
  assert.equal(out.ahead, null);
  assert.equal(out.behind, null);
});

test('findGitDir finds the enclosing repo from a subdirectory', async () => {
  const has = new Set(['/Users/jon/repo/.git']);
  const exists = (p) => has.has(p);
  assert.strictEqual(await findGitDir('/Users/jon/repo', exists), '/Users/jon/repo');
  assert.strictEqual(await findGitDir('/Users/jon/repo/packages/cli', exists), '/Users/jon/repo');
  assert.strictEqual(await findGitDir('/Users/jon/repo/docs/', exists), '/Users/jon/repo');
  assert.strictEqual(await findGitDir('/Users/jon/other', exists), null);
});

test('findGitDir stops at the nearest .git (nested repo or worktree file)', async () => {
  const has = new Set(['/r/.git', '/r/vendor/lib/.git']);
  const exists = async (p) => has.has(p);
  assert.strictEqual(await findGitDir('/r/vendor/lib/src', exists), '/r/vendor/lib');
});

test('findGitDir walks Windows paths up to the drive root', async () => {
  const seen = [];
  const exists = (p) => { seen.push(p); return p === 'C:/.git'; };
  assert.strictEqual(await findGitDir('C:\\Users\\jon\\repo', exists), 'C:/');
  assert.deepStrictEqual(seen, ['C:\\Users\\jon\\repo/.git', 'C:/Users/jon/.git', 'C:/Users/.git', 'C:/.git']);
});

test('parentDir returns null at the filesystem root', () => {
  assert.strictEqual(parentDir('/'), null);
  assert.strictEqual(parentDir('/a'), '/');
  assert.strictEqual(parentDir('C:/'), null);
  assert.strictEqual(parentDir('C:/a'), 'C:/');
  assert.strictEqual(parentDir('/a/b/'), '/a');
});

test('activityBuckets puts today last and old prompts out of range', () => {
  const now = Date.now();
  const counts = activityBuckets([now, now - 3600_000, now - 20 * 86400_000], 14);
  assert.equal(counts.length, 14);
  assert.ok(counts[13] >= 1); // today
  assert.equal(counts.reduce((a, b) => a + b, 0) >= 1, true);
});

test('activityBuckets: yesterday lands in slot 12', () => {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const yesterdayNoon = midnight.getTime() - 12 * 3600_000;
  const counts = activityBuckets([yesterdayNoon], 14);
  assert.equal(counts[12], 1);
});

function withTZ(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try { fn(); } finally {
    if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev;
  }
}

test('activityBuckets: calendar days across the autumn DST change (25h day)', () => {
  withTZ('America/Chicago', () => {
    const now = new Date(2026, 10, 5, 10, 0).getTime(); // Thu Nov 5 2026, CST
    const prompt = new Date(2026, 9, 30, 0, 30).getTime(); // Fri Oct 30 2026, CDT, 6 days ago
    const counts = activityBuckets([prompt], 14, now);
    assert.equal(counts[7], 1);
  });
});

test('activityBuckets: calendar days across the spring DST change (23h day)', () => {
  withTZ('America/Chicago', () => {
    const now = new Date(2026, 2, 12, 10, 0).getTime(); // Thu Mar 12 2026, CDT
    const prompt = new Date(2026, 2, 6, 23, 30).getTime(); // Fri Mar 6 2026, CST, 6 days ago
    const counts = activityBuckets([prompt], 14, now);
    assert.equal(counts[7], 1);
  });
});

test('activityBuckets: oldest slot starts at local midnight 13 days ago', () => {
  withTZ('America/Chicago', () => {
    const now = new Date(2026, 10, 5, 10, 0).getTime();
    const inside = new Date(2026, 9, 23, 0, 0).getTime();
    const outside = new Date(2026, 9, 22, 23, 59).getTime();
    const counts = activityBuckets([inside, outside], 14, now);
    assert.equal(counts[0], 1);
    assert.equal(counts.reduce((a, b) => a + b, 0), 1);
  });
});

const { newlyWaiting } = require('../lib/notify');

test('newlyWaiting: never fires on first poll (prev null)', () => {
  assert.deepEqual(newlyWaiting(null, new Map([['a', 'waiting']])), []);
});

test('newlyWaiting: fires on busy -> waiting', () => {
  const prev = new Map([['a', 'busy']]);
  const next = new Map([['a', 'waiting']]);
  assert.deepEqual(newlyWaiting(prev, next), ['a']);
});

test('newlyWaiting: no repeat while still waiting', () => {
  const prev = new Map([['a', 'waiting']]);
  const next = new Map([['a', 'waiting']]);
  assert.deepEqual(newlyWaiting(prev, next), []);
});

test('newlyWaiting: brand-new session already waiting fires', () => {
  const prev = new Map();
  const next = new Map([['b', 'waiting']]);
  assert.deepEqual(newlyWaiting(prev, next), ['b']);
});

test('newlyWaiting: busy sessions never fire', () => {
  const prev = new Map([['a', 'waiting']]);
  const next = new Map([['a', 'busy'], ['b', 'busy']]);
  assert.deepEqual(newlyWaiting(prev, next), []);
});

const { estimateCost, rateFor, normalizeModel } = require('../lib/pricing');

test('rateFor matches by prefix, most specific first, with opus-tier fallback', () => {
  assert.equal(rateFor('claude-fable-5-1').input, 10);
  assert.equal(rateFor('claude-fable-5-1').cacheRead, 0.25); // not the usual 0.1x
  assert.equal(rateFor('claude-opus-5-5').input, 4);
  assert.equal(rateFor('claude-opus-5-5').cacheRead, 0.2);
  assert.equal(rateFor('claude-opus-5').input, 5);
  assert.equal(rateFor('claude-opus-4-8').input, 5);
  assert.equal(rateFor('claude-opus-4-1').input, 15);
  assert.equal(rateFor('claude-sonnet-5-5').output, 10);
  assert.equal(rateFor('claude-sonnet-4-6').output, 15);
  assert.equal(rateFor('claude-haiku-5-5').input, 0.1);
  assert.equal(rateFor('claude-haiku-4-5-20251001').input, 1);
  assert.equal(rateFor('claude-sonnet-5').cacheRead, 0.2); // default 0.1x input
  assert.equal(rateFor('claude-sonnet-5').cacheWrite, 2.5); // 1.25x input
  assert.equal(rateFor('claude-sonnet-5').assumed, false);
  assert.equal(rateFor('some-unknown-model').input, 5);
  assert.equal(rateFor('some-unknown-model').assumed, true);
  assert.equal(rateFor('us.anthropic.claude-sonnet-4-6-v1:0').input, 3);
  assert.equal(rateFor('us.anthropic.claude-sonnet-4-6-v1:0').assumed, false);
  assert.equal(rateFor('claude-opus-4-5@20251101').input, 5);
  assert.equal(rateFor('claude-opus-4-5@20251101').assumed, false);
  assert.equal(rateFor('claude-mythos-5-1').cacheRead, 0.25);
});

test('prototype-named model ids and override keys are treated as plain strings', () => {
  const { loadPricing: lp, costReport: cr } = require('../lib/pricing');
  for (const id of ['constructor', '__proto__']) {
    const r = rateFor(id);
    assert.equal(r.assumed, true);
    assert.equal(typeof r.input, 'number');
  }
  assert.equal(cr({ constructor: { input: 1e6, output: 0, cacheRead: 0, cacheCreation: 0 } }).usd, 5);
  const t = lp(JSON.parse('{"overrides":{"__proto__":{"input":1,"output":1,"cacheRead":1,"cacheWrite":1}}}'), null);
  assert.equal(overrideFor('input', t), null);
  assert.equal(rateFor('anything', t).assumed, true);
});

test('normalizeModel maps bare family aliases to the current generation', () => {
  assert.equal(normalizeModel('sonnet'), 'claude-sonnet-5-5');
  assert.equal(normalizeModel('opus'), 'claude-opus-5-5');
  assert.equal(normalizeModel('haiku'), 'claude-haiku-5-5');
  assert.equal(normalizeModel('claude-opus-5'), 'claude-opus-5');
  assert.equal(normalizeModel(null), '');
  assert.equal(rateFor('sonnet').input, 2);
});

test('estimateCost uses the row cacheRead when set and 1.25x input for cache writes', () => {
  // 1M of each bucket on fable ($10 in / $50 out / $0.25 cache read):
  // input 10 + output 50 + cacheRead 0.25 + cacheCreation 12.5 = 72.75
  const usd = estimateCost({
    'claude-fable-5': { input: 1e6, output: 1e6, cacheRead: 1e6, cacheCreation: 1e6 },
  });
  assert.ok(Math.abs(usd - 72.75) < 1e-9, String(usd));
});

test('estimateCost sums across models and handles empty', () => {
  assert.equal(estimateCost({}), 0);
  assert.equal(estimateCost(null), 0);
  const usd = estimateCost({
    'claude-haiku-4-5': { input: 1e6, output: 0, cacheRead: 0, cacheCreation: 0 },
    'claude-sonnet-5': { input: 0, output: 1e6, cacheRead: 0, cacheCreation: 0 },
  });
  assert.ok(Math.abs(usd - 11) < 1e-9, String(usd)); // $1 + $10
});

// --- modelPricing overrides (same shape as Claude Code's managed setting) ---
const { loadPricing, overrideFor, costReport } = require('../lib/pricing');

const SONNET_ROW = { input: 2.4, output: 12, cacheRead: 0.24, cacheWrite: 3 };

test('loadPricing: managed wins whole over config; neither gives the empty table', () => {
  const managed = { multiplier: 0.85, overrides: { 'claude-sonnet-4-6': SONNET_ROW } };
  const config = { multiplier: 2, overrides: { 'claude-opus-5-5': SONNET_ROW } };
  const m = loadPricing(managed, config);
  assert.equal(m.source, 'managed');
  assert.equal(m.multiplier, 0.85);
  assert.deepEqual(Object.keys(m.overrides), ['claude-sonnet-4-6']);
  const c = loadPricing(null, config);
  assert.equal(c.source, 'config');
  assert.equal(c.multiplier, 2);
  const none = loadPricing(undefined, undefined);
  assert.deepEqual(none, { multiplier: 1, overrides: {}, source: null });
});

test('loadPricing: bad multiplier falls back to 1, bad rows drop one by one, never throws', () => {
  const raw = {
    multiplier: 'lots',
    overrides: {
      good: SONNET_ROW,
      negative: { ...SONNET_ROW, input: -1 },
      missing: { input: 1, output: 2, cacheRead: 0.1 },
      huge: { ...SONNET_ROW, output: 10001 },
      notObject: 'x',
    },
  };
  const p = loadPricing(raw, null);
  assert.equal(p.multiplier, 1);
  assert.deepEqual(Object.keys(p.overrides), ['good']);
  assert.deepEqual(loadPricing({ multiplier: 11 }, null).multiplier, 1);
  assert.deepEqual(loadPricing({ overrides: 'nope' }, null).overrides, {});
  assert.deepEqual(loadPricing('garbage', null).source, null);
});

test('overrideFor: exact key, then bare built-in id, then dated snapshot of a built-in id', () => {
  const pricing = loadPricing({ overrides: { 'claude-sonnet-4-6': SONNET_ROW, 'gw-alias': { ...SONNET_ROW, input: 9 } } }, null);
  assert.equal(overrideFor('claude-sonnet-4-6', pricing), pricing.overrides['claude-sonnet-4-6']);
  assert.equal(overrideFor('claude-sonnet-4-6-20260101', pricing), pricing.overrides['claude-sonnet-4-6']);
  assert.equal(overrideFor('us.anthropic.claude-sonnet-4-6-v1:0', pricing), pricing.overrides['claude-sonnet-4-6']);
  assert.equal(overrideFor('claude-sonnet-4-6@20260101', pricing), pricing.overrides['claude-sonnet-4-6']);
  assert.equal(overrideFor('gw-alias', pricing).input, 9);
  assert.equal(overrideFor('gw-alias-20260101', pricing), null); // non-built-in keys match exactly only
  assert.equal(overrideFor('claude-opus-5-5', pricing), null);
  assert.equal(overrideFor('claude-opus-5-5', null), null);
});

test('rateFor with pricing: override replaces the bundled row, cacheWrite is absolute, multiplier scales all', () => {
  const pricing = loadPricing({ multiplier: 0.5, overrides: { 'claude-sonnet-4-6': SONNET_ROW } }, null);
  const r = rateFor('claude-sonnet-4-6', pricing);
  assert.deepEqual(r, { input: 1.2, output: 6, cacheRead: 0.12, cacheWrite: 1.5, assumed: false });
  const bundled = rateFor('claude-opus-5-5', pricing); // no override: bundled x multiplier
  assert.equal(bundled.input, 2);
  assert.equal(bundled.cacheWrite, 2.5);
  const unknown = rateFor('mystery-model', pricing);
  assert.equal(unknown.assumed, true);
  const covered = rateFor('mystery-model', loadPricing({ overrides: { 'mystery-model': SONNET_ROW } }, null));
  assert.equal(covered.assumed, false); // an override clears the flag
});

test('costReport totals and lists the models that fell through to the default rate', () => {
  const usage = {
    'claude-opus-5-5': { input: 1e6, output: 0, cacheRead: 0, cacheCreation: 0 },
    'mystery-b': { input: 1e6, output: 0, cacheRead: 0, cacheCreation: 0 },
    'mystery-a': { input: 0, output: 1e6, cacheRead: 0, cacheCreation: 0 },
  };
  const r = costReport(usage);
  assert.ok(Math.abs(r.usd - (4 + 5 + 25)) < 1e-9, String(r.usd));
  assert.deepEqual(r.assumedModels, ['mystery-a', 'mystery-b']);
  assert.deepEqual(costReport({}), { usd: 0, assumedModels: [] });
  assert.deepEqual(costReport(null), { usd: 0, assumedModels: [] });
  assert.equal(estimateCost(usage), r.usd);
});

const { matchesPrefix } = require('../lib/ignore');
const PREFIXES = ['/users/alex/local sites/buildertrend', '/users/alex/repos/buildertrend repos'];

test('matchesPrefix hides a prefix root and everything under it', () => {
  assert.equal(matchesPrefix('/Users/alex/Local Sites/buildertrend', PREFIXES), true);
  assert.equal(matchesPrefix('/Users/alex/Local Sites/buildertrend/app/public/wp-content/plugins/bt-blocks', PREFIXES), true);
  assert.equal(matchesPrefix('/Users/alex/repos/Buildertrend repos/bt-ai-tools', PREFIXES), true);
});

test('matchesPrefix does not match sibling paths or partial names', () => {
  assert.equal(matchesPrefix('/Users/alex/Projects/buildertrend-ideas', PREFIXES), false);
  assert.equal(matchesPrefix('/Users/alex/Local Sites/buildertrend-other', PREFIXES), false);
  assert.equal(matchesPrefix('/Users/alex/Local Sites/north-ave', PREFIXES), false);
});

// Windows-style paths must canonicalize to forward slashes and group correctly.
test('canonicalize normalizes Windows paths to forward slashes', () => {
  assert.equal(canonicalize('C:\\Users\\alex\\projects\\site\\'), 'C:/Users/alex/projects/site');
  assert.equal(canonicalize('C:/Users/alex/projects/site'), 'C:/Users/alex/projects/site');
});

test('worktreeRoot folds Windows worktree paths', () => {
  const r = worktreeRoot('C:\\Users\\alex\\site\\.claude\\worktrees\\brave-fox-1a2b3c');
  assert.equal(r.root, 'C:/Users/alex/site');
  assert.equal(r.worktree, 'brave-fox-1a2b3c');
});

test('encodeProjectDir handles drive letters', () => {
  assert.equal(encodeProjectDir('C:\\Users\\alex\\my site'), 'C--Users-alex-my-site');
});

test('matchesPrefix works across separator styles', () => {
  const prefixes = ['c:/users/alex/old sites'];
  assert.equal(matchesPrefix('C:\\Users\\alex\\Old Sites\\legacy', prefixes), true);
  assert.equal(matchesPrefix('C:\\Users\\alex\\other', prefixes), false);
});

// --- Daily usage bucketing (cost history) ---
const { scanLine, mergeDays, dailyCostSeries } = require('../lib/transcripts');

function assistantLine({ id, model, ts, input = 0, output = 0 }) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    message: { id, model, usage: { input_tokens: input, output_tokens: output } },
  });
}

function freshScan() {
  return { offset: 0, aiTitle: null, usage: {}, days: {}, lastMsgId: null, lastModel: null, changes: undefined };
}

// Local-time timestamps so the tests pass in any timezone.
const AUG10 = new Date(2026, 7, 10, 14, 30).toISOString();
const AUG11 = new Date(2026, 7, 11, 9, 0).toISOString();

test('scanLine buckets usage into local days per model', () => {
  const scan = freshScan();
  scanLine(assistantLine({ id: 'm1', model: 'claude-opus-5', ts: AUG10, input: 100, output: 10 }), scan);
  scanLine(assistantLine({ id: 'm2', model: 'claude-opus-5', ts: AUG11, input: 200, output: 20 }), scan);
  assert.equal(scan.days['2026-08-10']['claude-opus-5'].input, 100);
  assert.equal(scan.days['2026-08-11']['claude-opus-5'].output, 20);
  // totals still accumulate as before
  assert.equal(scan.usage['claude-opus-5'].input, 300);
});

test('scanLine day buckets dedupe by message id', () => {
  const scan = freshScan();
  const line = assistantLine({ id: 'm1', model: 'claude-opus-5', ts: AUG10, input: 100 });
  scanLine(line, scan);
  scanLine(line, scan);
  assert.equal(scan.days['2026-08-10']['claude-opus-5'].input, 100);
});

test('scanLine without timestamp still counts totals, skips day bucket', () => {
  const scan = freshScan();
  scanLine(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5', usage: { input_tokens: 50 } } }), scan);
  assert.equal(scan.usage['claude-opus-5'].input, 50);
  assert.deepEqual(scan.days, {});
});

test('mergeDays merges nested day/model buckets', () => {
  const a = { '2026-08-10': { 'claude-opus-5': { input: 100, output: 0, cacheRead: 0, cacheCreation: 0 } } };
  const b = {
    '2026-08-10': { 'claude-opus-5': { input: 50, output: 5, cacheRead: 0, cacheCreation: 0 } },
    '2026-08-11': { 'claude-sonnet-5': { input: 10, output: 1, cacheRead: 0, cacheCreation: 0 } },
  };
  const m = mergeDays(mergeDays({}, a), b);
  assert.equal(m['2026-08-10']['claude-opus-5'].input, 150);
  assert.equal(m['2026-08-10']['claude-opus-5'].output, 5);
  assert.equal(m['2026-08-11']['claude-sonnet-5'].input, 10);
});

test('dailyCostSeries zero-fills and ends today', () => {
  const today = new Date(2026, 7, 11, 16, 0).getTime();
  const days = {
    '2026-08-10': { 'claude-opus-5': { input: 1_000_000, output: 0, cacheRead: 0, cacheCreation: 0 } },
  };
  const series = dailyCostSeries([days], 3, today);
  assert.equal(series.length, 3);
  assert.equal(series[0].cost, 0); // Aug 9
  assert.equal(series[1].cost, 5); // Aug 10: 1M opus-5 input tokens at $5/MTok
  assert.equal(series[1].tokens, 1_000_000);
  assert.equal(series[2].t, new Date(2026, 7, 11).getTime()); // today, local midnight
  assert.equal(series[2].cost, 0);
  const doubled = dailyCostSeries([days], 3, today, require('../lib/pricing').loadPricing({ multiplier: 2 }, null));
  assert.equal(doubled[1].cost, 10);
});

test('weeklyBuckets sums days into weeks, oldest first', () => {
  const series = Array.from({ length: 14 }, (_, i) => ({ cost: i < 7 ? 0.1 : 1 }));
  assert.deepEqual(require('../lib/transcripts').weeklyBuckets(series), [0.7, 7]);
});

test('weekly cost counts usage by day, not by last activity', () => {
  // A session resumed today whose only usage was 30 days ago adds nothing to this week.
  const { weeklyBuckets } = require('../lib/transcripts');
  const today = new Date(2026, 7, 11, 16, 0).getTime();
  const old = { '2026-07-12': { 'claude-opus-5': { input: 1_000_000, output: 0, cacheRead: 0, cacheCreation: 0 } } };
  const weeks = weeklyBuckets(dailyCostSeries([old], 56, today));
  assert.equal(weeks.length, 8);
  assert.equal(weeks[7], 0);
  assert.equal(weeks[3], 5); // Jul 12 falls in the week of Jul 8 to 14
  const now = { '2026-08-11': { 'claude-opus-5': { input: 1_000_000, output: 0, cacheRead: 0, cacheCreation: 0 } } };
  assert.equal(weeklyBuckets(dailyCostSeries([old, now], 56, today))[7], 5);
});

// --- Week × hour heatmap ---
const { weekHourHeat } = require('../lib/history');

test('weekHourHeat counts prompts into [dayOfWeek][hour] cells', () => {
  // Sunday 2026-08-09 14:xx local, twice; Monday 2026-08-10 09:xx once.
  const ts = [
    new Date(2026, 7, 9, 14, 5).getTime(),
    new Date(2026, 7, 9, 14, 55).getTime(),
    new Date(2026, 7, 10, 9, 0).getTime(),
  ];
  const heat = weekHourHeat(ts);
  assert.equal(heat.length, 7);
  assert.equal(heat[0].length, 24);
  assert.equal(heat[0][14], 2); // Sunday 2pm
  assert.equal(heat[1][9], 1);  // Monday 9am
  assert.equal(heat[3][12], 0);
});

test('weekHourHeat handles empty input', () => {
  const heat = weekHourHeat([]);
  assert.equal(heat.length, 7);
  assert.equal(heat.flat().reduce((a, b) => a + b, 0), 0);
});

// --- History line splitting ---
const { completeLines } = require('../lib/history');

test('completeLines leaves a line cut inside a multi-byte character for the next poll', () => {
  const full = Buffer.from('{"display":"old"}\n{"display":"Fix the café menu"}\n');
  const cut = full.indexOf(Buffer.from('é')) + 1;
  const first = completeLines(full.subarray(0, cut));
  assert.deepEqual(first.lines, ['{"display":"old"}']);
  assert.equal(first.consumed, '{"display":"old"}\n'.length);
  const second = completeLines(full.subarray(first.consumed));
  assert.deepEqual(second.lines, ['{"display":"Fix the café menu"}']);
  assert.equal(first.consumed + second.consumed, full.length);
});

test('completeLines reads nothing until a line ends', () => {
  assert.deepEqual(completeLines(Buffer.from('{"display":"caf')), { lines: [], consumed: 0 });
});

// --- Search query filters ---
const { parseSearchQuery } = require('../lib/search');

test('parseSearchQuery passes plain text through', () => {
  const p = parseSearchQuery('deploy hooks');
  assert.equal(p.text, 'deploy hooks');
  assert.equal(p.project, null);
  assert.equal(p.since, null);
});

test('parseSearchQuery extracts project: filter', () => {
  const p = parseSearchQuery('project:dashboard deploy');
  assert.equal(p.text, 'deploy');
  assert.equal(p.project, 'dashboard');
});

test('parseSearchQuery extracts since: with relative days', () => {
  const now = new Date(2026, 7, 15, 12, 0).getTime();
  const p = parseSearchQuery('since:7d deploy', now);
  assert.equal(p.text, 'deploy');
  assert.equal(p.since, now - 7 * 86400000);
});

test('parseSearchQuery extracts since: with a date', () => {
  const p = parseSearchQuery('since:2026-08-01 deploy');
  assert.equal(p.since, new Date(2026, 7, 1).getTime());
});

test('parseSearchQuery ignores malformed since: values', () => {
  const p = parseSearchQuery('since:soon deploy');
  assert.equal(p.since, null);
  assert.equal(p.text, 'deploy');
  for (const v of ['2026-02-30', '2026-13-01', '2026-12-45', '2026-00-10', '2026-12-00']) {
    const q = parseSearchQuery(`since:${v} deploy`);
    assert.equal(q.since, null, v);
    assert.equal(q.text, 'deploy', v);
  }
  assert.equal(parseSearchQuery('since:2028-02-29').since, new Date(2028, 1, 29).getTime());
});

// --- Per-project notification mute ---
const { isProjectMuted } = require('../lib/notify');

test('isProjectMuted matches case-insensitively and tolerates separators', () => {
  const muted = ['/Users/alex/Projects/claude-dashboard'];
  assert.equal(isProjectMuted('/users/alex/projects/Claude-Dashboard', muted), true);
  assert.equal(isProjectMuted('/Users/alex/Projects/other', muted), false);
});

test('isProjectMuted handles empty or missing list', () => {
  assert.equal(isProjectMuted('/Users/alex/p', []), false);
  assert.equal(isProjectMuted('/Users/alex/p', undefined), false);
});

// --- Mission Control: subagent summary ---
const { subagentSummary, shouldReadMeta } = require('../lib/transcripts');

test('shouldReadMeta retries until a meta file has actually been parsed', () => {
  assert.equal(shouldReadMeta(undefined), true);
  assert.equal(shouldReadMeta({ agentFromMeta: false }), true);
  assert.equal(shouldReadMeta({ agentFromMeta: true }), false);
});

test('subagentSummary carries count and tokens rounded to 0.1M', () => {
  const meta = {
    subagentCount: 3,
    subagentUsage: { 'claude-opus-5': { input: 1500000, output: 40000, cacheRead: 0, cacheCreation: 0 } },
  };
  assert.deepEqual(subagentSummary(meta), { count: 3, mtok: 1.5 });
});

test('subagentSummary is null without subagents', () => {
  assert.equal(subagentSummary({}), null);
  assert.equal(subagentSummary({ subagentCount: 0 }), null);
});

// --- Insights: response-time buckets ---
function userLine(ts, text) {
  return JSON.stringify({ type: 'user', timestamp: ts, message: { content: text } });
}

test('scanLine buckets the gap between assistant output and your next prompt', () => {
  const scan = freshScan();
  const t0 = new Date(2026, 7, 10, 14, 0, 0).getTime();
  scanLine(assistantLine({ id: 'm1', model: 'claude-opus-5', ts: new Date(t0).toISOString(), input: 10 }), scan);
  scanLine(userLine(new Date(t0 + 12000).toISOString(), 'next question'), scan);
  assert.deepEqual(scan.waits, [1, 0, 0, 0]); // 12s -> under 30s
  scanLine(assistantLine({ id: 'm2', model: 'claude-opus-5', ts: new Date(t0 + 60000).toISOString(), input: 10 }), scan);
  scanLine(userLine(new Date(t0 + 60000 + 5 * 60000).toISOString(), 'later'), scan);
  assert.deepEqual(scan.waits, [1, 0, 1, 0]); // 5m -> under 10m
});

test('scanLine wait tracking ignores tool results, long gaps, and double counts', () => {
  const scan = freshScan();
  const t0 = new Date(2026, 7, 10, 14, 0, 0).getTime();
  scanLine(assistantLine({ id: 'm1', model: 'claude-opus-5', ts: new Date(t0).toISOString(), input: 10 }), scan);
  // tool result (user-type record) must not count
  scanLine(JSON.stringify({ type: 'user', timestamp: new Date(t0 + 2000).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } }), scan);
  // away for 45 minutes: consumed but not counted
  scanLine(userLine(new Date(t0 + 45 * 60000).toISOString(), 'back now'), scan);
  // second prompt with no assistant in between: not counted
  scanLine(userLine(new Date(t0 + 46 * 60000).toISOString(), 'another'), scan);
  assert.deepEqual(scan.waits || [0, 0, 0, 0], [0, 0, 0, 0]);
});

// --- Budgets ---
const { budgetLevel } = require('../lib/pricing');

test('budgetLevel reports the highest threshold crossed', () => {
  assert.equal(budgetLevel(50, 100), 0);
  assert.equal(budgetLevel(75, 100), 75);
  assert.equal(budgetLevel(92, 100), 90);
  assert.equal(budgetLevel(140, 100), 100);
});

test('budgetLevel is 0 without a budget', () => {
  assert.equal(budgetLevel(50, 0), 0);
  assert.equal(budgetLevel(50, null), 0);
});

test('typicalWait names the median bucket', () => {
  const { typicalWait } = require('../lib/pricing');
  assert.equal(typicalWait([5, 1, 0, 0]), 'under 30s');
  assert.equal(typicalWait([1, 1, 4, 0]), 'under 10m');
  assert.equal(typicalWait([0, 0, 0, 0]), null);
});

// --- Full-text transcript search ---
const { transcriptLineMatch } = require('../lib/search');

test('transcriptLineMatch finds text in user and assistant turns', () => {
  const u = JSON.stringify({ type: 'user', timestamp: '2026-08-10T14:00:00Z', message: { content: 'where is the Postgres config' } });
  const a = JSON.stringify({ type: 'assistant', timestamp: '2026-08-10T14:00:05Z', message: { content: [{ type: 'text', text: 'The postgres settings live in db.yml' }] } });
  const mu = transcriptLineMatch(u, 'postgres');
  assert.equal(mu.role, 'you');
  assert.ok(mu.text.includes('Postgres config'));
  const ma = transcriptLineMatch(a, 'postgres');
  assert.equal(ma.role, 'claude');
  assert.ok(ma.text.includes('db.yml'));
});

test('transcriptLineMatch skips tool results, harness noise, and non-matches', () => {
  const tool = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'postgres blah' }] } });
  assert.equal(transcriptLineMatch(tool, 'postgres'), null);
  const noise = JSON.stringify({ type: 'user', message: { content: '<system-reminder>postgres</system-reminder>' } });
  assert.equal(transcriptLineMatch(noise, 'postgres'), null);
  const miss = JSON.stringify({ type: 'user', message: { content: 'nothing here' } });
  assert.equal(transcriptLineMatch(miss, 'postgres'), null);
});

test('transcriptLineMatch finds queries with a double quote or backslash', () => {
  const line = JSON.stringify({ type: 'user', message: { content: 'rename "oldName" in C:\\Users\\jon\\app' } });
  assert.ok(transcriptLineMatch(line, '"oldname"').text.includes('"oldName"'));
  assert.ok(transcriptLineMatch(line, 'c:\\users\\jon').text.includes('C:\\Users'));
  assert.equal(transcriptLineMatch(line, '"newname"'), null);
});

test('transcriptLineMatch finds a phrase across a line break, tab or doubled spaces', () => {
  const u = JSON.stringify({ type: 'user', message: { content: 'please fix the\nbuild before lunch' } });
  assert.equal(transcriptLineMatch(u, 'the build').text, 'please fix the build before lunch');
  const a = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'run  the\ttests twice' }] } });
  assert.equal(transcriptLineMatch(a, 'the tests').text, 'run the tests twice');
  assert.equal(transcriptLineMatch(u, 'the lunch'), null);
});

test('searchHistory finds a phrase across a line break, tab or doubled spaces', async () => {
  const { searchHistory } = require('../lib/search');
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'dash-hist-'));
  const file = require('path').join(dir, 'history.jsonl');
  const rows = ['please fix the\nbuild before lunch', 'run  the   tests twice', 'tabs\tbetween words', 'say "hi"\nthen go'];
  require('fs').writeFileSync(file, rows.map((display, i) => JSON.stringify({ display, timestamp: i + 1, project: '/tmp/x' })).join('\n') + '\n');
  try {
    const snippets = async (q) => (await searchHistory(q, { file })).map((r) => r.snippet);
    assert.deepEqual(await snippets('the build'), ['please fix the build before lunch']);
    assert.deepEqual(await snippets('the tests'), ['run the tests twice']);
    assert.deepEqual(await snippets('tabs  between'), ['tabs between words']);
    assert.deepEqual(await snippets('"hi" then'), ['say "hi" then go']);
    assert.deepEqual(await snippets('fix lunch'), []);
  } finally {
    require('fs').rmSync(dir, { recursive: true, force: true });
  }
});

// --- Linux terminal detection ---
const { findOnPath } = require('../lib/config');

test('findOnPath walks PATH dirs with the injected exists check', () => {
  const exists = (p) => p === '/usr/bin/kitty';
  assert.equal(findOnPath('kitty', '/usr/local/bin:/usr/bin', exists), '/usr/bin/kitty');
  assert.equal(findOnPath('missing', '/usr/local/bin:/usr/bin', exists), null);
  assert.equal(findOnPath('kitty', '', exists), null);
});

// --- What did Claude change: git log parsing + session linking ---
const { parseGitLog, linkCommitsToSessions } = require('../lib/gitlog');

test('parseGitLog splits records and attaches shortstat', () => {
  const raw = '\x1eaaa111\x1f1755200000\x1fFix the header\x1fJon Imms\x1fClaude Fable 5 <noreply@anthropic.com>\n' +
    ' 3 files changed, 40 insertions(+), 9 deletions(-)\n' +
    '\x1ebbb222\x1f1755100000\x1fManual tweak\x1fJon Imms\x1f\n';
  const commits = parseGitLog(raw);
  assert.equal(commits.length, 2);
  assert.equal(commits[0].sha, 'aaa111');
  assert.equal(commits[0].ts, 1755200000000);
  assert.equal(commits[0].subject, 'Fix the header');
  assert.equal(commits[0].claude, true);
  assert.equal(commits[0].stat, '3 files changed, 40 insertions(+), 9 deletions(-)');
  assert.equal(commits[1].claude, false);
  assert.equal(commits[1].stat, null);
});

test('claudeWorktreeHeads lists the HEADs of the repo\'s .claude/worktrees checkouts only', () => {
  const { claudeWorktreeHeads } = require('../lib/gitlog');
  const porcelain = [
    'worktree /Users/jon/My Repo', 'HEAD 1111111111111111111111111111111111111111', 'branch refs/heads/main', '',
    'worktree /Users/jon/My Repo/.claude/worktrees/feat', 'HEAD 2222222222222222222222222222222222222222', 'branch refs/heads/feat', '',
    'worktree /Users/jon/My Repo/.claude/worktrees/detached', 'HEAD 3333333333333333333333333333333333333333', 'detached', '',
    'worktree /Users/jon/My Repo/.claude/worktrees/unborn', 'HEAD 0000000000000000000000000000000000000000', 'branch refs/heads/new', '',
    'worktree /Users/jon/elsewhere', 'HEAD 4444444444444444444444444444444444444444', 'branch refs/heads/other', '',
    'worktree /Users/jon/My Repo/.claude/worktrees/same', 'HEAD 2222222222222222222222222222222222222222', 'detached', '',
  ].join('\n');
  assert.deepEqual(claudeWorktreeHeads(porcelain), [
    '2222222222222222222222222222222222222222',
    '3333333333333333333333333333333333333333',
  ]);
  assert.deepEqual(claudeWorktreeHeads('worktree /r\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n'), []);
  assert.deepEqual(claudeWorktreeHeads(''), []);
  // Windows paths and CRLF output
  const win = 'worktree C:/Code/repo\r\nHEAD aaaaaaa\r\n\r\nworktree C:/Code/repo/.claude/worktrees/x\r\nHEAD bbbbbbb\r\n';
  assert.deepEqual(claudeWorktreeHeads(win), ['bbbbbbb']);
});

test('logArgs walks HEAD plus each worktree head', () => {
  const { logArgs } = require('../lib/gitlog');
  const a = logArgs('/r', 30, ['abc1234']);
  assert.deepEqual(a.slice(0, 3), ['-C', '/r', 'log']);
  assert.deepEqual(a.slice(-4), ['-n', '30', 'HEAD', 'abc1234']);
  assert.deepEqual(logArgs('/r', 5).slice(-3), ['-n', '5', 'HEAD']);
});

test('linkCommitsToSessions matches a commit inside a session activity window', () => {
  const commits = [{ sha: 'aaa111', ts: 1000000, claude: true }, { sha: 'bbb222', ts: 5000000, claude: true }];
  const sessions = [{ sessionId: 's1', title: 'Build the thing', startedAt: 900000, lastActivityAt: 1200000 }];
  const linked = linkCommitsToSessions(commits, sessions);
  assert.equal(linked[0].sessionId, 's1');
  assert.equal(linked[0].sessionTitle, 'Build the thing');
  assert.equal(linked[1].sessionId, undefined);
});

// --- Claude.ai chats import ---
const { normalizeChats, searchChats } = require('../lib/chats');

test('normalizeChats slims conversations and extracts text from content blocks', () => {
  const raw = [{
    uuid: 'c1', name: 'Trip planning', summary: '',
    created_at: '2026-08-01T10:00:00Z', updated_at: '2026-08-02T09:00:00Z',
    chat_messages: [
      { sender: 'human', text: 'Plan a trip to Lisbon', content: [], created_at: '2026-08-01T10:00:00Z' },
      { sender: 'assistant', text: '', content: [{ type: 'text', text: 'Three days is enough for...' }], created_at: '2026-08-01T10:00:30Z' },
    ],
  }, {
    uuid: 'c2', name: '', chat_messages: [],
    created_at: '2026-08-01T10:00:00Z', updated_at: '2026-08-01T10:00:00Z',
  }];
  const chats = normalizeChats(raw);
  assert.equal(chats.length, 1); // empty conversation dropped
  assert.equal(chats[0].id, 'c1');
  assert.equal(chats[0].name, 'Trip planning');
  assert.equal(chats[0].count, 2);
  assert.equal(chats[0].messages[0].who, 'you');
  assert.equal(chats[0].messages[1].who, 'claude');
  assert.equal(chats[0].messages[1].text, 'Three days is enough for...');
});

test('normalizeChats falls back to the first message for unnamed chats', () => {
  const raw = [{
    uuid: 'c3', name: '', created_at: '2026-08-01T10:00:00Z', updated_at: '2026-08-01T10:00:00Z',
    chat_messages: [{ sender: 'human', text: 'What is a CIDR block and why does it matter', content: [], created_at: '2026-08-01T10:00:00Z' }],
  }];
  assert.ok(normalizeChats(raw)[0].name.startsWith('What is a CIDR block'));
});

test('searchChats matches names and message text with snippets', () => {
  const chats = [{
    id: 'c1', name: 'Trip planning', updatedAt: 100,
    messages: [{ who: 'claude', text: 'Book the Alfama walking tour early', ts: 90 }],
  }];
  const byName = searchChats('trip', chats);
  assert.equal(byName[0].chatId, 'c1');
  const byText = searchChats('alfama', chats);
  assert.ok(byText[0].snippet.toLowerCase().includes('alfama'));
  assert.equal(searchChats('nothing-here', chats).length, 0);
});

// --- Install-kind detection (self-update) ---
const { detectInstallKind, updatePlan, npmCliCandidates } = require('../lib/update');

test('detectInstallKind: git checkout wins when a .git dir is present', () => {
  assert.equal(detectInstallKind('/Users/alex/AI Projects/claude-dashboard', true), 'git');
});

test('detectInstallKind: global npm install', () => {
  assert.equal(
    detectInstallKind('/usr/local/lib/node_modules/claude-mission-control', false),
    'npm'
  );
});

test('detectInstallKind: npx cache is npx even though it sits in node_modules', () => {
  assert.equal(
    detectInstallKind('/Users/alex/.npm/_npx/abc123/node_modules/claude-mission-control', false),
    'npx'
  );
});

test('detectInstallKind: brew Cellar is brew even with node_modules and .git absent checks', () => {
  assert.equal(
    detectInstallKind('/opt/homebrew/Cellar/claude-mission-control/1.7.0/libexec/lib/node_modules/claude-mission-control', false),
    'brew'
  );
});

test('detectInstallKind: brew/npx path signals beat a stray .git dir', () => {
  assert.equal(
    detectInstallKind('/Users/alex/.npm/_npx/abc123/node_modules/claude-mission-control', true),
    'npx'
  );
});

test('detectInstallKind: Windows npx cache path', () => {
  assert.equal(
    detectInstallKind('C:\\Users\\alex\\AppData\\Local\\npm-cache\\_npx\\abc\\node_modules\\claude-mission-control', false),
    'npx'
  );
});

test('detectInstallKind: pnpm/yarn/volta/bun globals are not npm (manual instead)', () => {
  assert.equal(detectInstallKind('/Users/alex/Library/pnpm/global/5/node_modules/claude-mission-control', false), 'unknown');
  assert.equal(detectInstallKind('/Users/alex/.config/yarn/global/node_modules/claude-mission-control', false), 'unknown');
  assert.equal(detectInstallKind('/Users/alex/.volta/tools/image/packages/claude-mission-control/lib/node_modules/claude-mission-control', false), 'unknown');
  assert.equal(detectInstallKind('/Users/alex/.bun/install/global/node_modules/claude-mission-control', false), 'unknown');
});

test('detectInstallKind: plain directory with no signals is unknown', () => {
  assert.equal(detectInstallKind('/Users/alex/Downloads/claude-dashboard', false), 'unknown');
});


test('updatePlan: git installs run git pull --ff-only in the app dir', () => {
  const plan = updatePlan('git');
  assert.equal(plan.type, 'run');
  assert.equal(plan.cmd, 'git');
  assert.deepEqual(plan.args, ['pull', '--ff-only']);
});

test('updatePlan: npm installs reinstall the published package by name', () => {
  const plan = updatePlan('npm', 'claude-mission-control');
  assert.equal(plan.type, 'run');
  assert.equal(plan.cmd, 'npm');
  assert.deepEqual(plan.args, ['install', '-g', 'claude-mission-control@latest']);
});

test('updatePlan: brew and npx are manual with a command to show', () => {
  const brew = updatePlan('brew', 'claude-mission-control');
  assert.equal(brew.type, 'manual');
  assert.ok(brew.message.includes('brew upgrade claude-dashboard'));
  assert.ok(!brew.message.includes('claude-mission-control'));
  const npx = updatePlan('npx', 'claude-mission-control');
  assert.equal(npx.type, 'manual');
  assert.ok(npx.message.toLowerCase().includes('npx'));
});

test('updatePlan: unknown installs get manual instructions, never a command', () => {
  const plan = updatePlan('unknown');
  assert.equal(plan.type, 'manual');
});

test('npmCliCandidates covers the unix prefix and Windows layouts', () => {
  const unix = npmCliCandidates('/opt/homebrew/bin');
  assert.ok(unix.some((p) => p.replace(/\\/g, '/').endsWith('/opt/homebrew/lib/node_modules/npm/bin/npm-cli.js')));
  const win = npmCliCandidates('C:/Program Files/nodejs');
  assert.ok(win.some((p) => p.replace(/\\/g, '/').endsWith('C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js')));
});

// --- custom session names ---
const { applySessionName } = require('../lib/config');

test('sessionTitle prefers a custom name over the transcript-derived title', () => {
  const { sessionTitle } = require('../lib/transcripts');
  const meta = { sessionId: 'abc12345-x', aiTitle: 'Fix the login bug', firstUserPrompt: 'help me' };
  assert.deepEqual(sessionTitle(meta, { 'abc12345-x': 'Login work' }), { title: 'Login work', source: 'custom' });
  assert.deepEqual(sessionTitle(meta, { 'other': 'nope' }), { title: 'Fix the login bug', source: 'ai-title' });
  assert.deepEqual(sessionTitle(meta), { title: 'Fix the login bug', source: 'ai-title' });
});

test('applySessionName trims, caps at 80 chars, and deletes on empty', () => {
  const a = applySessionName({}, 's1', '  My session  ');
  assert.deepEqual(a, { s1: 'My session' });
  const b = applySessionName(a, 's2', 'x'.repeat(100));
  assert.equal(b.s2.length, 80);
  assert.equal(b.s1, 'My session');
  const c = applySessionName(b, 's1', '   ');
  assert.deepEqual(Object.keys(c), ['s2']);
  assert.deepEqual(Object.keys(applySessionName({ s1: 'a' }, 's1', '')), []);
});

test('applySessionName does not mutate its input', () => {
  const orig = { s1: 'a' };
  applySessionName(orig, 's1', 'b');
  assert.deepEqual(orig, { s1: 'a' });
});

// --- self-update outcome ---
const { updateOutcome } = require('../lib/update');

test('updateOutcome restarts when the on-disk version differs from the running one', () => {
  // Tree already pulled by hand (or a previous click): running 1.8.0, disk 1.9.0.
  assert.deepEqual(updateOutcome('1.8.0', '1.9.0', true), { unchanged: false, willRestart: true });
  assert.deepEqual(updateOutcome('1.8.0', '1.9.0', false), { unchanged: false, willRestart: false });
});

test('updateOutcome reports unchanged when disk still matches the running version', () => {
  assert.deepEqual(updateOutcome('1.8.0', '1.8.0', true), { unchanged: true, willRestart: false });
  assert.deepEqual(updateOutcome('1.8.0', null, true), { unchanged: true, willRestart: false });
});

// --- npx finding a dashboard already running ---
const { isOlderVersion, alreadyRunningMessage } = require('../lib/update');

test('isOlderVersion compares dotted versions numerically', () => {
  assert.equal(isOlderVersion('1.24.0', '1.25.0'), true);
  assert.equal(isOlderVersion('1.9.0', '1.10.0'), true);
  assert.equal(isOlderVersion('1.25.0', '1.25.0'), false);
  assert.equal(isOlderVersion('2.0.0', '1.25.0'), false);
  assert.equal(isOlderVersion('1.25', '1.25.0'), false);
  assert.equal(isOlderVersion('dev', '1.25.0'), false);
});

test('alreadyRunningMessage warns when the running copy is older', () => {
  const url = 'http://127.0.0.1:4517';
  const lines = alreadyRunningMessage(url, '1.24.0', '1.25.0');
  assert.equal(lines[0], `claude-dashboard is already running at ${url}`);
  assert.equal(lines.length, 3);
  assert.match(lines[1], /v1\.24\.0, older than this one \(v1\.25\.0\)/);
});

test('alreadyRunningMessage stays one line for same, newer or unknown versions', () => {
  const url = 'http://127.0.0.1:4517';
  assert.equal(alreadyRunningMessage(url, '1.25.0', '1.25.0').length, 1);
  assert.equal(alreadyRunningMessage(url, '1.26.0', '1.25.0').length, 1);
  assert.equal(alreadyRunningMessage(url, null, '1.25.0').length, 1);
});

// --- waitingReason and reasonText ---
const { waitingReason, reasonText } = require('../lib/transcripts');

// Transcript record builders. Shapes mirror real ~/.claude transcripts.
function userPrompt(text) {
  return { type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } };
}
function toolResult(id) {
  return { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } };
}
function assistantText(text) {
  return { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } };
}
function assistantTool(id, name, input) {
  return { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } };
}
function askQuestion(id, question, labels) {
  return assistantTool(id, 'AskUserQuestion', {
    questions: [{ question, header: 'Pick', multiSelect: false, options: labels.map((label) => ({ label, description: '' })) }],
  });
}

test('waitingReason: pending AskUserQuestion yields a question with option labels', () => {
  const r = waitingReason([
    userPrompt('build it'),
    assistantText('Some thinking first.'),
    askQuestion('t1', 'Which payment provider?', ['Stripe', 'Adyen', 'Braintree']),
  ]);
  assert.deepEqual(r, { kind: 'question', text: 'Which payment provider?', options: ['Stripe', 'Adyen', 'Braintree'] });
});

test('waitingReason: an answered question falls through to the later text', () => {
  const r = waitingReason([
    userPrompt('build it'),
    askQuestion('t1', 'Which payment provider?', ['Stripe', 'Adyen']),
    toolResult('t1'),
    assistantText('Going with Stripe. Shall I also wire the webhook?'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Going with Stripe. Shall I also wire the webhook?' });
});

test('waitingReason: pending Bash call is a permission with the command', () => {
  const r = waitingReason([
    userPrompt('run the tests'),
    assistantTool('t2', 'Bash', { command: 'npm test -- checkout', description: 'Run checkout tests' }),
  ]);
  assert.deepEqual(r, { kind: 'permission', text: 'Bash npm test -- checkout' });
});

test('waitingReason: pending Edit call is a permission with the file path', () => {
  const r = waitingReason([
    userPrompt('fix it'),
    assistantTool('t3', 'Edit', { file_path: '/repo/src/cart.ts', old_string: 'a', new_string: 'b' }),
  ]);
  assert.deepEqual(r, { kind: 'permission', text: 'Edit /repo/src/cart.ts' });
});

test('waitingReason: permission text is capped at 120 characters', () => {
  const r = waitingReason([userPrompt('go'), assistantTool('t4', 'Bash', { command: 'x'.repeat(500) })]);
  assert.equal(r.kind, 'permission');
  assert.equal(r.text.length, 120);
});

test('waitingReason: reply uses the last line ending in a question mark', () => {
  const r = waitingReason([
    userPrompt('go'),
    assistantText('Done with the endpoint.\n\nTwo options remain.\n\nWhich one do you want?\n\nI can start either now.'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Which one do you want?' });
});

test('waitingReason: reply without a question mark uses the first line of the final paragraph', () => {
  const r = waitingReason([
    userPrompt('go'),
    assistantText('## Summary\n\nAll 14 tests pass.\n\n- **Next:** deploy when ready.\n- second bullet'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Next: deploy when ready.' });
});

test('waitingReason: only the last turn counts — an old question is not resurfaced', () => {
  const r = waitingReason([
    userPrompt('first'),
    askQuestion('t1', 'Old question?', ['a', 'b']),
    userPrompt('second prompt, answered by typing'),
    assistantText('Okay, doing that now.'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Okay, doing that now.' });
});

test('waitingReason: harness noise user records do not start a new turn', () => {
  const r = waitingReason([
    userPrompt('go'),
    askQuestion('t1', 'Which one?', ['a', 'b']),
    userPrompt('<local-command-caveat>Caveat: the messages below…</local-command-caveat>'),
  ]);
  assert.equal(r.kind, 'question');
});

test('waitingReason: sidechain records are ignored', () => {
  const r = waitingReason([
    userPrompt('go'),
    { ...assistantTool('s1', 'Bash', { command: 'ls' }), isSidechain: true },
    assistantText('Finished.'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Finished.' });
});

test('waitingReason: question text and options are capped', () => {
  const r = waitingReason([userPrompt('go'), askQuestion('t1', 'q'.repeat(400), ['a'.repeat(80), 'b', 'c', 'd', 'e', 'f', 'g'])]);
  assert.equal(r.text.length, 200);
  assert.equal(r.options.length, 6);
  assert.equal(r.options[0].length, 40);
});

test('waitingReason: no assistant turn returns null', () => {
  assert.equal(waitingReason([userPrompt('hello')]), null);
  assert.equal(waitingReason([]), null);
});

test('waitingReason: a plain-string last prompt still starts a new turn', () => {
  const r = waitingReason([
    userPrompt('first'),
    askQuestion('t1', 'Old question?', ['a', 'b']),
    { type: 'user', message: { role: 'user', content: 'second prompt' } },
    assistantText('Okay, doing that now.'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Okay, doing that now.' });
});

test('waitingReason: backticked identifiers keep their underscores, lose the backticks', () => {
  const r = waitingReason([
    userPrompt('go'),
    assistantText('Rename `file_path` to `path`?'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'Rename file_path to path?' });
});

test('waitingReason: a doubled list marker is fully stripped', () => {
  const r = waitingReason([
    userPrompt('go'),
    assistantText('Some notes.\n\n- 1. first item\n- second item'),
  ]);
  assert.deepEqual(r, { kind: 'reply', text: 'first item' });
});

test('waitingReason: a pending ExitPlanMode reads as a plain approval prompt', () => {
  const r = waitingReason([
    userPrompt('plan it'),
    assistantTool('t5', 'ExitPlanMode', { plan: '## Plan\n\n1. Do the thing\n2. Do the other thing' }),
  ]);
  assert.deepEqual(r, { kind: 'permission', text: 'ExitPlanMode approve the plan' });
});

test('Collector.reasonFor: waitingFor wins over the stored transcript reason', () => {
  const { Collector } = require('../lib/collector');
  const c = new Collector();
  c.raw.metaBySession.set('s1', { waitingReason: { kind: 'question', text: 'Which?', options: ['a'] } });
  assert.deepEqual(
    c.reasonFor({ sessionId: 's1', waitingFor: 'typed answer' }),
    { kind: 'reply', text: 'typed answer' }
  );
  assert.deepEqual(
    c.reasonFor({ sessionId: 's1', waitingFor: null }),
    { kind: 'question', text: 'Which?', options: ['a'] }
  );
  assert.equal(c.reasonFor({ sessionId: 'nope' }), null);
});

test('reasonText formats each kind for a notification body', () => {
  assert.equal(reasonText({ kind: 'question', text: 'Which one?', options: ['a', 'b'] }), 'Which one? (a / b)');
  assert.equal(reasonText({ kind: 'question', text: 'Which one?', options: [] }), 'Which one?');
  assert.equal(reasonText({ kind: 'permission', text: 'Bash npm test' }), 'permission: Bash npm test');
  assert.equal(reasonText({ kind: 'reply', text: 'Shall I continue?' }), 'Shall I continue?');
  assert.equal(reasonText(null), 'Claude is waiting for your input');
});

const { diffLines } = require('../lib/diff');

test('diffLines: identical inputs produce no hunks', () => {
  const r = diffLines('a\nb\nc\n', 'a\nb\nc\n');
  assert.deepEqual(r, { hunks: [], added: 0, removed: 0, truncated: false, tooLarge: false });
});

test('diffLines: pure insert', () => {
  const r = diffLines('a\nb\n', 'a\nx\nb\n');
  assert.equal(r.added, 1);
  assert.equal(r.removed, 0);
  assert.equal(r.hunks.length, 1);
  assert.deepEqual(r.hunks[0].lines, [[' ', 'a'], ['+', 'x'], [' ', 'b']]);
  assert.deepEqual([r.hunks[0].aStart, r.hunks[0].aLines, r.hunks[0].bStart, r.hunks[0].bLines], [1, 2, 1, 3]);
});

test('diffLines: pure delete', () => {
  const r = diffLines('a\nx\nb\n', 'a\nb\n');
  assert.equal(r.added, 0);
  assert.equal(r.removed, 1);
  assert.deepEqual(r.hunks[0].lines, [[' ', 'a'], ['-', 'x'], [' ', 'b']]);
});

test('diffLines: replacement in the middle', () => {
  const r = diffLines('a\nb\nc\n', 'a\nB\nc\n');
  assert.deepEqual(r.hunks[0].lines, [[' ', 'a'], ['-', 'b'], ['+', 'B'], [' ', 'c']]);
  assert.equal(r.added, 1);
  assert.equal(r.removed, 1);
});

test('diffLines: distant edits become two hunks with 3 lines of context', () => {
  const a = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
  const b = a.replace('l2', 'L2').replace('l17', 'L17');
  const r = diffLines(a, b);
  assert.equal(r.hunks.length, 2);
  assert.equal(r.hunks[0].aStart, 1);           // context can't go above line 1
  assert.deepEqual(r.hunks[0].lines.map((l) => l[0]), [' ', ' ', '-', '+', ' ', ' ', ' ']);
  assert.equal(r.hunks[1].aStart, 15);          // l14 is index 14 → line 15
  assert.equal(r.hunks[1].bStart, 15);
});

test('diffLines: nearby edits merge into one hunk', () => {
  const a = Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n');
  const b = a.replace('l3', 'L3').replace('l7', 'L7'); // 3 unchanged lines between → merged
  const r = diffLines(a, b);
  assert.equal(r.hunks.length, 1);
});

test('diffLines: trailing newline difference alone is not a change', () => {
  assert.equal(diffLines('a\nb', 'a\nb\n').hunks.length, 0);
});

test('diffLines: empty original is a pure insert; empty result is a pure delete', () => {
  assert.equal(diffLines('', 'a\nb\n').added, 2);
  assert.equal(diffLines('a\nb\n', '').removed, 2);
  assert.deepEqual(diffLines('', '').hunks, []);
});

test('diffLines: maxChanges caps the output and sets truncated', () => {
  const a = Array.from({ length: 50 }, (_, i) => `a${i}`).join('\n');
  const b = Array.from({ length: 50 }, (_, i) => `b${i}`).join('\n');
  const r = diffLines(a, b, { maxChanges: 10 });
  assert.equal(r.truncated, true);
  const changed = r.hunks.flatMap((h) => h.lines).filter((l) => l[0] !== ' ').length;
  assert.ok(changed <= 10, `expected ≤10 changed lines, got ${changed}`);
});

test('diffLines: oversized input is refused with tooLarge', () => {
  const big = 'x'.repeat(500 * 1024);
  const r = diffLines(big, 'y');
  assert.equal(r.tooLarge, true);
  assert.deepEqual(r.hunks, []);
});
const { recordChange, mergeChanges } = require('../lib/changes');

test('recordChange adds versions in order and dedupes by version', () => {
  const c = {};
  recordChange(c, '/p/a.js', { backupFileName: 'h@v2', version: 2, backupTime: '2026-09-12T10:00:02.000Z' });
  recordChange(c, '/p/a.js', { backupFileName: 'h@v1', version: 1, backupTime: '2026-09-12T10:00:01.000Z' });
  recordChange(c, '/p/a.js', { backupFileName: 'h@v2', version: 2, backupTime: '2026-09-12T10:00:02.000Z' });
  assert.deepEqual(c['/p/a.js'].versions.map((v) => v.v), [1, 2]);
  assert.equal(c['/p/a.js'].versions[0].backup, 'h@v1');
  assert.equal(c['/p/a.js'].first, Date.parse('2026-09-12T10:00:01.000Z'));
  assert.equal(c['/p/a.js'].last, Date.parse('2026-09-12T10:00:02.000Z'));
});

test('mergeChanges unions paths and versions', () => {
  const a = {};
  recordChange(a, '/p/a.js', { backupFileName: 'h@v1', version: 1, backupTime: '2026-09-12T10:00:01.000Z' });
  const b = {};
  recordChange(b, '/p/a.js', { backupFileName: 'h@v2', version: 2, backupTime: '2026-09-12T10:00:02.000Z' });
  recordChange(b, '/p/b.js', { backupFileName: 'g@v1', version: 1, backupTime: '2026-09-12T10:00:03.000Z' });
  mergeChanges(a, b);
  assert.deepEqual(Object.keys(a).sort(), ['/p/a.js', '/p/b.js']);
  assert.deepEqual(a['/p/a.js'].versions.map((v) => v.v), [1, 2]);
});

test('scanLine: a file-history-delta records the real path and version', () => {
  const scan = freshScan();
  scanLine(JSON.stringify({
    type: 'file-history-delta', messageId: 'm', snapshotMessageId: 's',
    trackingPath: '/enc/odd/path/lib/config.js',
    backup: { backupFileName: '8c806e5de25a5806@v1', version: 1, backupTime: '2026-08-26T12:20:00.000Z', realParentDir: '/Users/x/repo/lib' },
  }), scan);
  assert.deepEqual(Object.keys(scan.changes), ['/Users/x/repo/lib/config.js']);
  assert.equal(scan.changes['/Users/x/repo/lib/config.js'].versions[0].backup, '8c806e5de25a5806@v1');
});

test('scanLine: a file-history-snapshot merges every tracked backup', () => {
  const scan = freshScan();
  scanLine(JSON.stringify({
    type: 'file-history-snapshot', messageId: 'm',
    snapshot: { messageId: 'm', timestamp: 't', trackedFileBackups: {
      'README.md': { backupFileName: '2e90@v2', version: 2, backupTime: '2026-08-26T12:21:56.192Z', realParentDir: '/Users/x/repo' },
      'lib/update.js': { backupFileName: 'f8b7@v2', version: 2, backupTime: '2026-08-26T12:21:56.192Z', realParentDir: '/Users/x/repo/lib' },
    } },
  }), scan);
  assert.deepEqual(Object.keys(scan.changes).sort(), ['/Users/x/repo/README.md', '/Users/x/repo/lib/update.js']);
});

test('scanLine: a snapshot repeating a delta version is a no-op; count is distinct paths', () => {
  const scan = freshScan();
  const bk = { backupFileName: '2e90@v1', version: 1, backupTime: '2026-08-26T12:21:56.192Z', realParentDir: '/Users/x/repo' };
  scanLine(JSON.stringify({ type: 'file-history-delta', trackingPath: 'README.md', backup: bk }), scan);
  scanLine(JSON.stringify({ type: 'file-history-snapshot', snapshot: { trackedFileBackups: { 'README.md': bk } } }), scan);
  assert.equal(scan.changes['/Users/x/repo/README.md'].versions.length, 1);
  assert.equal(Object.keys(scan.changes).length, 1);
});

test('scanLine: an empty snapshot creates no changes map', () => {
  const scan = freshScan();
  scanLine(JSON.stringify({ type: 'file-history-snapshot', snapshot: { trackedFileBackups: {} } }), scan);
  assert.equal(scan.changes, undefined);
});

test('mergeChanges into a fresh map leaves the source entries untouched', () => {
  const cached = {};
  recordChange(cached, '/p/a.js', { backupFileName: 'h@v1', version: 1, backupTime: '2026-09-12T10:00:01.000Z' });
  const sub = {};
  recordChange(sub, '/p/a.js', { backupFileName: 'h@v2', version: 2, backupTime: '2026-09-12T10:00:02.000Z' });
  const merged = mergeChanges(mergeChanges({}, cached), sub);
  assert.deepEqual(merged['/p/a.js'].versions.map(v => v.v), [1, 2]);
  assert.deepEqual(cached['/p/a.js'].versions.map(v => v.v), [1]);
  assert.notEqual(merged['/p/a.js'], cached['/p/a.js']);
});

const { changeFiles, relPath, backupPath, diffTarget, realPathOf, sessionChangeList, sessionFileDiff } = require('../lib/changes');

test('changeFiles orders by last edit desc and numbers stably', () => {
  const c = {
    '/r/b.js': { versions: [{ v: 1, backup: 'b@v1', at: 10 }], first: 10, last: 10 },
    '/r/a.js': { versions: [{ v: 1, backup: 'a@v1', at: 5 }, { v: 2, backup: 'a@v2', at: 30 }], first: 5, last: 30 },
  };
  const files = changeFiles(c);
  assert.deepEqual(files.map((f) => [f.n, f.path]), [[0, '/r/a.js'], [1, '/r/b.js']]);
});

test('relPath strips the project root, leaves outside paths absolute', () => {
  assert.equal(relPath('/r/lib/x.js', '/r'), 'lib/x.js');
  assert.equal(relPath('/r/lib/x.js', '/r/'), 'lib/x.js');
  assert.equal(relPath('/Users/me/.claude/projects/p/memory/m.md', '/r'), '/Users/me/.claude/projects/p/memory/m.md');
  assert.equal(relPath('/rest/x.js', '/r'), '/rest/x.js'); // prefix but not a directory boundary
});

test('backupPath confines reads to the session directory', () => {
  const p = backupPath('e84aac52-9396-4e16-9b0f-22e515c501e0', '6a2e7148c75ec392@v1');
  assert.ok(p.replace(/\\/g, '/').endsWith('/file-history/e84aac52-9396-4e16-9b0f-22e515c501e0/6a2e7148c75ec392@v1'));
  assert.equal(backupPath('../sessions', '6a2e7148c75ec392@v1'), null);
  assert.equal(backupPath('e84aac52-9396-4e16-9b0f-22e515c501e0', '../../settings.json'), null);
  assert.equal(backupPath('e84aac52-9396-4e16-9b0f-22e515c501e0', 'zz@v1'), null);
});

test('diffTarget: anything but a positive integer means the file on disk', () => {
  assert.equal(diffTarget(undefined), 'disk');
  assert.equal(diffTarget(null), 'disk');
  assert.equal(diffTarget('disk'), 'disk');
  assert.equal(diffTarget(NaN), 'disk');
  assert.equal(diffTarget(0), 'disk');
  assert.equal(diffTarget('2'), 2);
  assert.equal(diffTarget(3), 3);
});

test('recordChange keeps a null backup at v1 (file created), ignores one at v>1', () => {
  const c = {};
  recordChange(c, '/p/new.js', { backupFileName: null, version: 1, backupTime: '2026-09-12T10:00:00.000Z' });
  assert.deepEqual(c['/p/new.js'].versions, [{ v: 1, backup: null, at: Date.parse('2026-09-12T10:00:00.000Z') }]);
  recordChange(c, '/p/new.js', { backupFileName: 'h@v2', version: 2, backupTime: '2026-09-12T10:00:02.000Z' });
  recordChange(c, '/p/new.js', { backupFileName: null, version: 3, backupTime: '2026-09-12T10:00:03.000Z' });
  assert.deepEqual(c['/p/new.js'].versions.map((v) => v.v), [1, 2]);
});

test('sessionChangeList: a created file (v1 null backup) diffs against empty original', async () => {
  const changes = { '/p/new.js': { versions: [{ v: 1, backup: null, at: 10 }], first: 10, last: 10 } };
  const reader = async (p) => (p === '/p/new.js' ? 'a\nb\n' : null);
  const { files } = await sessionChangeList({ sessionId: 's', changes, root: '/p', readFile: reader });
  assert.deepEqual(files[0], {
    n: 0, path: '/p/new.js', rel: 'new.js', versions: [1], first: 10, last: 10,
    exists: true, missingBackup: false, added: 2, removed: 0, tooLarge: false, truncated: false,
  });
});

test('sessionFileDiff: v1 null backup with no `to` is a pure insert against disk', async () => {
  const changes = { '/p/new.js': { versions: [{ v: 1, backup: null, at: 10 }], first: 10, last: 10 } };
  const reader = async (p) => (p === '/p/new.js' ? 'a\nb\n' : null);
  const d = await sessionFileDiff({ sessionId: 's', changes, n: 0, from: undefined, to: undefined, root: '/p', readFile: reader });
  assert.equal(d.from, 1);
  assert.equal(d.to, 'disk');
  assert.equal(d.hunks.length, 1);
  assert.deepEqual(d.hunks[0].lines, [['+', 'a'], ['+', 'b']]);
  assert.equal(d.added, 2);
  assert.equal(d.removed, 0);
});

test('realPathOf: a Windows realParentDir gives a forward-slash key that relPath can shorten', () => {
  const key = realPathOf('lib/config.js', { realParentDir: 'C:\\Users\\x\\repo\\lib' });
  assert.equal(key, 'C:/Users/x/repo/lib/config.js');
  assert.equal(relPath(key, 'C:/Users/x/repo'), 'lib/config.js');
});

test('realPathOf: joins realParentDir with the key basename', () => {
  assert.equal(realPathOf('/private/tmp/x/y.md', { realParentDir: '/real/dir' }), '/real/dir/y.md');
  assert.equal(realPathOf('/private/tmp/x/y.md', { realParentDir: '/real/dir/' }), '/real/dir/y.md');
  assert.equal(realPathOf(null, { realParentDir: '/real/dir' }), null);
  assert.equal(realPathOf('/private/tmp/x/y.md', { realParentDir: undefined }), null);
  assert.equal(realPathOf('/private/tmp/x/y.md', null), null);
});

const { applySessionNote } = require('../lib/config');

test('applySessionNote trims, caps at 2000 chars, and deletes on empty', () => {
  const a = applySessionNote({}, 's1', '  remember the webhook  ');
  assert.deepEqual(a, { s1: 'remember the webhook' });
  const b = applySessionNote(a, 's1', 'x'.repeat(2500));
  assert.equal(b.s1.length, 2000);
  const c = applySessionNote(b, 's1', '   ');
  assert.deepEqual(c, {});
  assert.deepEqual(applySessionNote(undefined, 's2', 'n'), { s2: 'n' });
});

test('applySessionNote does not mutate its input', () => {
  const orig = { s1: 'keep' };
  const next = applySessionNote(orig, 's2', 'new');
  assert.deepEqual(orig, { s1: 'keep' });
  assert.deepEqual(next, { s1: 'keep', s2: 'new' });
});

const { searchNotes } = require('../lib/search');

test('searchNotes matches note text with project and since filters', () => {
  const groups = new Map([
    ['/r/alpha', { path: '/r/alpha', sessions: [{ sessionId: 'a1', lastActivityAt: 1000 }, { sessionId: 'a2', lastActivityAt: 5000 }] }],
    ['/r/beta', { path: '/r/beta', sessions: [{ sessionId: 'b1', lastActivityAt: 9000 }] }],
  ]);
  const notes = { a1: 'Remember the Stripe webhook', a2: 'unrelated', b1: 'stripe keys rotated' };
  const all = searchNotes('stripe', groups, notes);
  assert.deepEqual(all.map((r) => r.sessionId), ['b1', 'a1']); // newest first
  assert.equal(all[1].project, '/r/alpha');
  assert.deepEqual(searchNotes('stripe project:beta', groups, notes).map((r) => r.sessionId), ['b1']);
  assert.deepEqual(searchNotes('stripe since:2026-01-01', groups, notes, Date.parse('2026-06-01')).map((r) => r.sessionId), []);
});

test('searchNotes since: filter keeps only sessions active on or after the cutoff', () => {
  const groups = new Map([
    ['/r/alpha', {
      path: '/r/alpha',
      sessions: [
        { sessionId: 'new1', lastActivityAt: Date.parse('2026-09-10') },
        { sessionId: 'old1', lastActivityAt: Date.parse('2026-08-01') },
      ],
    }],
  ]);
  const notes = { new1: 'stripe webhook fixed', old1: 'stripe keys rotated' };
  const now = Date.parse('2026-09-15');
  assert.deepEqual(
    searchNotes('stripe since:2026-09-01', groups, notes, now).map((r) => r.sessionId),
    ['new1']
  );
});

test('searchNotes snippet is ellipsis-prefixed for a late match and tolerates non-string note values', () => {
  const groups = new Map([
    ['/r/alpha', {
      path: '/r/alpha',
      sessions: [
        { sessionId: 'late', lastActivityAt: 1000 },
        { sessionId: 'weird', lastActivityAt: 2000 },
      ],
    }],
  ]);
  const notes = {
    late: 'x'.repeat(80) + ' stripe webhook secret rotated',
    weird: { a1: 42 },
  };
  const results = searchNotes('stripe', groups, notes);
  assert.deepEqual(results.map((r) => r.sessionId), ['late']);
  assert.equal(results[0].snippet.startsWith('…'), true);
});

const { mergePlugins, mergeMcp, publicServer, redactUrl } = require('../lib/inventory');

const DAY = 86400000;
const T0 = Date.parse('2026-09-01T00:00:00Z');

test('mergePlugins joins installs with enabled state and marketplace freshness', () => {
  const installed = {
    'superpowers@official': [{ scope: 'user', installPath: '/plugins/cache/x/a/1.0.0', version: 'abc123', installedAt: '2026-08-01T00:00:00Z', lastUpdated: '2026-08-20T00:00:00Z' }],
    'figma@official': [{ scope: 'user', version: '2.2.111', installedAt: '2026-08-01T00:00:00Z', lastUpdated: '2026-09-01T00:00:00Z' }],
  };
  const enabled = { 'superpowers@official': true, 'figma@official': false, 'ghost@official': true };
  const markets = { official: { lastUpdated: '2026-09-01T00:00:00Z' } };
  const rows = mergePlugins(installed, enabled, markets, T0);
  assert.deepEqual(rows.map((r) => [r.id, r.enabled, r.installed, r.stale]), [
    ['ghost@official', true, false, false],
    ['superpowers@official', true, true, true],   // marketplace refreshed 12 days after the plugin
    ['figma@official', false, true, false],
  ]);
  assert.equal(rows[1].name, 'superpowers');
  assert.equal(rows[1].marketplace, 'official');
  assert.equal(rows[1].version, 'abc123');
  assert.equal(rows.find((r) => r.installed).installPath, '/plugins/cache/x/a/1.0.0');
  assert.equal(rows.find((r) => !r.installed).installPath, null);
});

test('mergePlugins: within a day of the marketplace refresh is not stale', () => {
  const rows = mergePlugins(
    { 'a@m': [{ version: '1', lastUpdated: '2026-09-01T00:00:00Z' }] },
    {},
    { m: { lastUpdated: '2026-09-01T12:00:00Z' } },
    T0
  );
  assert.equal(rows[0].stale, false);
  assert.equal(rows[0].enabled, false); // absent from enabledPlugins = off
});

test('publicServer strips env and headers and counts args', () => {
  const out = publicServer({ type: 'stdio', command: 'npx', args: ['-y', 'x'], env: { TOKEN: 'secret' }, headers: { Authorization: 'Bearer s' } });
  assert.deepEqual(out, { type: 'stdio', command: 'npx', args: 2, url: null });
  assert.equal(JSON.stringify(out).includes('secret'), false);
  assert.deepEqual(publicServer({ url: 'https://mcp.example/sse' }), { type: 'http', command: null, args: 0, url: 'https://mcp.example/sse' });
});

test('publicServer coerces a non-string type to http/stdio based on url', () => {
  assert.equal(publicServer({ type: 42, url: 'https://mcp.example/sse' }).type, 'http');
  assert.equal(publicServer({ type: 42 }).type, 'stdio');
  assert.equal(publicServer({ type: 'sse' }).type, 'sse');
});

test('redactUrl keeps origin and first path segment only, dropping userinfo/query/rest of path', () => {
  assert.equal(
    redactUrl('https://user:sekret@mcp.zapier.com/api/mcp/s/SECRET-TOKEN/mcp?api_key=Q'),
    'https://mcp.zapier.com/api/…'
  );
  assert.equal(redactUrl('https://mcp.sentry.dev/mcp'), 'https://mcp.sentry.dev/mcp');
  assert.equal(redactUrl('not a url'), null);
});

test('publicServer never leaks a secret embedded in the url', () => {
  const out = publicServer({ url: 'https://user:sekret@mcp.zapier.com/api/mcp/s/SECRET-TOKEN/mcp?api_key=Q', env: { T: 's' }, headers: { Authorization: 'x' } });
  const json = JSON.stringify(out);
  assert.equal(json.includes('sekret'), false);
  assert.equal(json.includes('SECRET-TOKEN'), false);
  assert.equal(json.includes('api_key'), false);
});

test('mergeMcp unions global, per-project, and .mcp.json servers with projects and auth flags', () => {
  const rows = mergeMcp({
    global: { sentry: { url: 'https://s/mcp' } },
    byProject: { '/r/a': { ruflo: { command: 'ruflo' } }, '/r/b': { ruflo: { command: 'ruflo' } } },
    mcpJsonByProject: { '/r/b': { playwright: { command: 'npx', args: ['@playwright/mcp'] } } },
    needsAuth: { sentry: { timestamp: 1 } },
  });
  assert.deepEqual(rows.map((r) => [r.name, r.scope, r.projects, r.needsAuth]), [
    ['playwright', 'mcp.json', ['/r/b'], false],
    ['ruflo', 'project', ['/r/a', '/r/b'], false],
    ['sentry', 'global', [], true],
  ]);
  assert.equal(rows[0].args, 1);
});

test('mergeMcp: disabledIn/active reflect per-project disabled servers, global rows always active', () => {
  const base = {
    global: { sentry: { url: 'https://s/mcp' } },
    byProject: { '/r/a': { ruflo: { command: 'ruflo' } }, '/r/b': { ruflo: { command: 'ruflo' } } },
    mcpJsonByProject: {},
    needsAuth: {},
  };
  const partial = mergeMcp({ ...base, disabledByProject: { '/r/a': new Set(['ruflo']) } });
  const ruflo1 = partial.find((r) => r.name === 'ruflo');
  assert.deepEqual(ruflo1.disabledIn, ['/r/a']);
  assert.equal(ruflo1.active, true);
  const sentry1 = partial.find((r) => r.name === 'sentry');
  assert.deepEqual(sentry1.disabledIn, []);
  assert.equal(sentry1.active, true);

  const both = mergeMcp({ ...base, disabledByProject: { '/r/a': new Set(['ruflo']), '/r/b': new Set(['ruflo']) } });
  const ruflo2 = both.find((r) => r.name === 'ruflo');
  assert.deepEqual(ruflo2.disabledIn, ['/r/a', '/r/b']);
  assert.equal(ruflo2.active, false);
});

test('mergeMcp: unmatched needsAuth keys become claude.ai rows; matched keys do not duplicate', () => {
  const rows = mergeMcp({
    global: { sentry: { url: 'https://s/mcp' } },
    byProject: {},
    mcpJsonByProject: {},
    needsAuth: { sentry: { timestamp: 1 }, 'claude.ai Sentry': { timestamp: 1 } },
  });
  assert.equal(rows.length, 2);
  const extra = rows.find((r) => r.name === 'claude.ai Sentry');
  assert.equal(extra.scope, 'claude.ai');
  assert.equal(extra.needsAuth, true);
  assert.equal(extra.type, 'remote');
  assert.deepEqual(extra.projects, []);
  assert.deepEqual(extra.disabledIn, []);
  assert.equal(extra.active, true);

  const rows2 = mergeMcp({
    global: {},
    byProject: {},
    mcpJsonByProject: {},
    needsAuth: { 'claude.ai Sentry': { timestamp: 1 } },
  });
  assert.equal(rows2.length, 1);
  assert.equal(rows2[0].name, 'claude.ai Sentry');
});

test('mergeMcp tolerates a non-object server def without throwing', () => {
  assert.doesNotThrow(() => {
    const rows = mergeMcp({ global: { x: null }, byProject: {}, mcpJsonByProject: {}, needsAuth: {} });
    assert.deepEqual(rows.map((r) => [r.name, r.command, r.args, r.url]), [['x', null, 0, null]]);
  });
});

test('mergePlugins: id without @ uses the whole id as name with an empty marketplace', () => {
  const rows = mergePlugins({ standalone: [{ version: '1' }] }, {}, {});
  assert.equal(rows[0].name, 'standalone');
  assert.equal(rows[0].marketplace, '');
});

test('mergePlugins: unknown marketplace is never stale', () => {
  const rows = mergePlugins(
    { 'a@ghost-market': [{ version: '1', lastUpdated: '2026-08-01T00:00:00Z' }] },
    {}, {}, T0
  );
  assert.equal(rows[0].stale, false);
});

test('mergePlugins: malformed dates parse to null and are never stale', () => {
  const rows = mergePlugins(
    { 'a@m': [{ version: '1', lastUpdated: 'nope' }] },
    {}, { m: { lastUpdated: 'nope' } }, T0
  );
  assert.equal(rows[0].lastUpdated, null);
  assert.equal(rows[0].stale, false);
});

const { agentStatus, parseAgentMeta, resolveTeam, agentColor, nameFromFile } = require('../lib/teams');

test('agentStatus: active within 120s of the last write, else done', () => {
  const now = 1_000_000;
  assert.equal(agentStatus(now - 119_000, now), 'active');
  assert.equal(agentStatus(now - 120_001, now), 'done');
  assert.equal(agentStatus(null, now), 'done');
});

test('nameFromFile parses real agent file names (leading `a` after `agent-`)', () => {
  assert.equal(nameFromFile('agent-aimpl-task1-3a975d315ff6d0fe.meta.json'), 'impl-task1');
  assert.equal(nameFromFile('agent-ax-1234567890abcdef.meta.json'), 'x');
  assert.equal(nameFromFile('agent-aimpl-task3-3a975d315ff6d0fe.jsonl'), 'impl-task3');
  assert.equal(nameFromFile('agent-a2d1d0cfae35e53f6.jsonl'), null); // unnamed: 16 hex chars, no name prefix
});

test('parseAgentMeta tolerates missing fields and falls back through description, file name, then hash', () => {
  assert.deepEqual(
    parseAgentMeta({ name: 'final-review', agentType: 'final-review', model: 'opus[1m]', teamName: 'swps-v2', color: 'blue' }, 'agent-afinal-review-5c7b5c7b5c7b5c7b.meta.json'),
    { name: 'final-review', type: 'final-review', model: 'opus[1m]', color: 'blue', team: 'swps-v2', description: null }
  );
  assert.deepEqual(
    parseAgentMeta({}, 'agent-aimpl-task1-3a975d315ff6d0fe.meta.json'),
    { name: 'impl-task1', type: null, model: null, color: null, team: null, description: null }
  );
  assert.deepEqual(
    parseAgentMeta(null, 'agent-ax-1234567890abcdef.meta.json'),
    { name: 'x', type: null, model: null, color: null, team: null, description: null }
  );
  assert.deepEqual(
    parseAgentMeta({}, 'agent-aimpl-task3-3a975d315ff6d0fe.jsonl'),
    { name: 'impl-task3', type: null, model: null, color: null, team: null, description: null }
  );
  assert.deepEqual(
    parseAgentMeta({}, 'agent-a2d1d0cfae35e53f6.jsonl'),
    { name: '#2d1d0cfa', type: null, model: null, color: null, team: null, description: null }
  );
  assert.deepEqual(
    parseAgentMeta({ description: 'Scoped re-review of T6 fix' }, 'agent-a2d1d0cfae35e53f6.jsonl'),
    { name: 'Scoped re-review of T6 fix', type: null, model: null, color: null, team: null, description: 'Scoped re-review of T6 fix' }
  );
  assert.deepEqual(
    parseAgentMeta({ name: 'x', description: 'd' }, 'agent-a2d1d0cfae35e53f6.jsonl'),
    { name: 'x', type: null, model: null, color: null, team: null, description: 'd' }
  );
});

test('resolveTeam prefers agent metadata, then the lead session, ignoring auto teams', () => {
  const teams = [
    { name: 'swps-v2', leadSessionId: 'lead-1' },
    { name: 'session-9b5fb426', leadSessionId: 'lead-2' },
  ];
  assert.equal(resolveTeam([{ team: 'swps-v2' }], teams, 'other'), 'swps-v2');
  assert.equal(resolveTeam([{ team: null }], teams, 'lead-1'), 'swps-v2');
  assert.equal(resolveTeam([{ team: 'session-9b5fb426' }], teams, 'lead-2'), null);
  assert.equal(resolveTeam([], teams, 'nobody'), null);
});

test('agentColor maps known names and falls back to muted', () => {
  assert.equal(agentColor('blue'), '#4a90e2');
  assert.equal(agentColor('nope'), 'var(--muted)');
  assert.equal(agentColor(null), 'var(--muted)');
});

const { overdueWaits } = require('../lib/notify');

test('overdueWaits: only waits past the threshold that have not been nagged', () => {
  const now = 10_000_000;
  const since = new Map([['a', now - 61 * 60000], ['b', now - 30 * 60000], ['c', now - 90 * 60000]]);
  assert.deepEqual(overdueWaits(now, since, 60 * 60000, new Set()), ['c', 'a']);
  assert.deepEqual(overdueWaits(now, since, 60 * 60000, new Set(['c'])), ['a']);
});

test('overdueWaits: threshold 0 or less disables the nag', () => {
  const now = 10_000_000;
  const since = new Map([['a', now - 5 * 3600000]]);
  assert.deepEqual(overdueWaits(now, since, 0, new Set()), []);
  assert.deepEqual(overdueWaits(now, since, -1, new Set()), []);
});

test('overdueWaits: exactly at the threshold counts as overdue', () => {
  const now = 10_000_000;
  assert.deepEqual(overdueWaits(now, new Map([['a', now - 60000]]), 60000, new Set()), ['a']);
});

const { trackWaits } = require('../lib/notify');

test('trackWaits: first sight of a waiting session sets the clock to now', () => {
  const waitingSince = new Map();
  const idleNotified = new Set();
  trackWaits(new Map([['a', 'waiting']]), waitingSince, idleNotified, 1000);
  assert.deepEqual([...waitingSince], [['a', 1000]]);
});

test('trackWaits: a repeated poll keeps the original timestamp', () => {
  const waitingSince = new Map([['a', 1000]]);
  const idleNotified = new Set();
  trackWaits(new Map([['a', 'waiting']]), waitingSince, idleNotified, 5000);
  assert.deepEqual([...waitingSince], [['a', 1000]]);
});

test('trackWaits: busy, shell, or unknown status clears both collections', () => {
  for (const status of ['busy', 'shell', 'unknown']) {
    const waitingSince = new Map([['a', 1000]]);
    const idleNotified = new Set(['a']);
    trackWaits(new Map([['a', status]]), waitingSince, idleNotified, 5000);
    assert.deepEqual([...waitingSince], []);
    assert.deepEqual([...idleNotified], []);
  }
});

test('trackWaits: a session absent from next clears both collections', () => {
  const waitingSince = new Map([['a', 1000]]);
  const idleNotified = new Set(['a']);
  trackWaits(new Map(), waitingSince, idleNotified, 5000);
  assert.deepEqual([...waitingSince], []);
  assert.deepEqual([...idleNotified], []);
});

test('trackWaits: re-entry after a bounce starts a fresh clock', () => {
  const waitingSince = new Map([['a', 1000]]);
  const idleNotified = new Set(['a']);
  trackWaits(new Map([['a', 'busy']]), waitingSince, idleNotified, 2000);
  trackWaits(new Map([['a', 'waiting']]), waitingSince, idleNotified, 3000);
  assert.deepEqual([...waitingSince], [['a', 3000]]);
  assert.ok(waitingSince.get('a') > 1000);
});

// --- managed settings location ---
const { managedSettingsPath } = require('../lib/paths');

test('managedSettingsPath is per platform and never under the home dir', () => {
  assert.equal(managedSettingsPath('darwin'), '/Library/Application Support/ClaudeCode/managed-settings.json');
  assert.equal(managedSettingsPath('linux'), '/etc/claude-code/managed-settings.json');
  assert.equal(managedSettingsPath('win32'), 'C:/Program Files/ClaudeCode/managed-settings.json');
  assert.ok(!managedSettingsPath('darwin').includes('.claude'));
});

// --- burn rate, cache hit ratio, top-N ---
const { burnRate, recordCostSample, cacheHitRatio, topByCost } = require('../lib/pricing');

test('burnRate is the pace over recent samples, not lifetime cost over process age', () => {
  const t0 = Date.UTC(2026, 9, 22, 12);
  const M = 60000;
  const at = (pairs) => pairs.map(([m, usd]) => [t0 + m * M, usd]);
  assert.equal(burnRate(at([[0, 100], [4, 101]]), t0 + 4 * M), null);       // under five minutes of samples
  assert.equal(burnRate(at([[0, 100], [5, 101]]), t0 + 5 * M), 12);         // $1 in 5 min, history ignored
  assert.equal(burnRate(at([[0, 144], [10, 144]]), t0 + 10 * M), null);     // resumed $144 session, idle
  assert.equal(burnRate(at([[0, 1], [60, 1.4]]), t0 + 60 * M), null);       // under $1/h
  assert.equal(burnRate(at([[0, 0], [30, 0.8]]), t0 + 30 * M), 2);          // whole dollars
  assert.equal(burnRate(at([[0, 1], [10, 2]]), t0 + 50 * M), null);         // no samples for a while
  assert.equal(burnRate([], t0), null);
  assert.equal(burnRate(null, t0), null);
});

test('recordCostSample keeps a 30-minute window and restarts when cost drops', () => {
  const t0 = Date.UTC(2026, 9, 22, 12);
  const M = 60000;
  const s = [];
  recordCostSample(s, 10, t0);
  recordCostSample(s, 10, t0 + 10000);                 // same cost within 30s: skipped
  assert.equal(s.length, 1);
  for (let m = 1; m <= 40; m++) recordCostSample(s, 10 + m * 0.1, t0 + m * M);
  assert.ok(s[1][0] > t0 + 40 * M - 30 * M);           // only the window survives
  assert.equal(burnRate(s, t0 + 40 * M), 6);           // $0.10 a minute
  recordCostSample(s, 2, t0 + 41 * M);                 // transcript rewritten
  assert.deepEqual(s, [[t0 + 41 * M, 2]]);
  recordCostSample(s, null, t0 + 42 * M);
  assert.equal(s.length, 1);
});

test('cacheHitRatio is cache reads over all input-side tokens, null when there are none', () => {
  assert.equal(cacheHitRatio({ m: { input: 10, output: 500, cacheRead: 90, cacheCreation: 0 } }), 0.9);
  assert.equal(cacheHitRatio({
    a: { input: 10, output: 0, cacheRead: 0, cacheCreation: 10 },
    b: { input: 0, output: 0, cacheRead: 20, cacheCreation: 0 },
  }), 0.5);
  assert.equal(cacheHitRatio({ m: { input: 0, output: 999, cacheRead: 0, cacheCreation: 0 } }), null);
  assert.equal(cacheHitRatio({}), null);
  assert.equal(cacheHitRatio(null), null);
});

test('topByCost sorts descending, caps at n, drops sub-cent entries, leaves input untouched', () => {
  const items = [{ id: 'a', cost: 1 }, { id: 'b', cost: 3 }, { id: 'c', cost: 0.004 }, { id: 'd', cost: 2 }];
  assert.deepEqual(topByCost(items, 2).map((i) => i.id), ['b', 'd']);
  assert.deepEqual(topByCost(items).map((i) => i.id), ['b', 'd', 'a']);
  assert.equal(items[0].id, 'a'); // not sorted in place
  assert.deepEqual(topByCost([], 5), []);
});

// --- per-session usage breakdown ---
const { usageBreakdown } = require('../lib/transcripts');

test('usageBreakdown: per model sorted by cost, subagent share, cache ratio, unpriced flag', () => {
  const meta = {
    usage: {
      'claude-opus-5-5': { input: 1e6, output: 0, cacheRead: 1e6, cacheCreation: 0 },  // 4 + 0.2 = 4.2
      'mystery': { input: 0, output: 1e5, cacheRead: 0, cacheCreation: 0 },            // 2.5 at fallback
    },
    subagentCount: 2,
    subagentUsage: { 'claude-haiku-5-5': { input: 1e6, output: 0, cacheRead: 0, cacheCreation: 0 } }, // 0.1
  };
  const u = usageBreakdown(meta);
  assert.equal(u.cost, 6.8);
  assert.equal(u.tokens, 3_100_000);
  assert.deepEqual(u.byModel.map((r) => r.model), ['claude-opus-5-5', 'mystery', 'claude-haiku-5-5']);
  assert.equal(u.byModel[0].cost, 4.2);
  assert.equal(u.byModel[0].cacheRead, 1e6);
  assert.deepEqual(u.subagents, { count: 2, cost: 0.1, tokens: 1e6 });
  assert.equal(u.cacheHitRatio, 1e6 / 3e6);
  assert.deepEqual(u.assumedModels, ['mystery']);
  assert.equal(u.context, null);
  assert.equal(u.tools, null);
  const withCtx = usageBreakdown({ ...meta, context: { tokens: 420_600, model: 'claude-opus-5-5' }, tools: { Bash: { count: 3, errors: 1 } } });
  assert.deepEqual(withCtx.context, { tokens: 421_000, window: 1_000_000, pct: 42 });
  assert.deepEqual(withCtx.tools, { total: 3, errors: 1, byName: [{ name: 'Bash', count: 3, errors: 1 }] });
});

test('usageBreakdown is null for a session with no usage and has no subagents block without them', () => {
  assert.equal(usageBreakdown({ usage: {} }), null);
  assert.equal(usageBreakdown({}), null);
  const u = usageBreakdown({ usage: { 'claude-sonnet-5-5': { input: 1000, output: 0, cacheRead: 0, cacheCreation: 0 } } });
  assert.equal(u.subagents, null);
  assert.equal(u.cost, 0);           // $0.002 rounds to 0.00 — the UI shows "$0.00"
  assert.equal(u.cacheHitRatio, 0);
});

// --- markdown directory helpers ---
const fsSync = require('fs');
const osMod = require('os');
const pathMod = require('path');
const { frontmatterDescription, frontmatterField, agentName, listAgents, listSkills } = require('../lib/mdfiles');

test('frontmatterDescription reads the description line of YAML frontmatter', () => {
  assert.equal(frontmatterDescription('---\nname: x\ndescription: "Does a thing"\n---\nbody'), 'Does a thing');
  assert.equal(frontmatterDescription('---\ndescription: plain\n---\n'), 'plain');
  assert.equal(frontmatterDescription('no frontmatter'), null);
  assert.equal(frontmatterDescription('---\nname: only\n---\n'), null);
  assert.equal(frontmatterDescription(''), null);
});

test('frontmatterDescription joins block scalars and unescapes single quotes', () => {
  const fm = (d) => `---\nname: x\n${d}\nmodel: sonnet\n---\nbody`;
  assert.equal(frontmatterDescription(fm('description: >-\n  Folded text here\n  more.')), 'Folded text here more.');
  assert.equal(frontmatterDescription(fm('description: >\n  One\n\n  two')), 'One two');
  assert.equal(frontmatterDescription(fm('description: |\n    Literal\n    lines')), 'Literal lines');
  assert.equal(frontmatterDescription(fm('description: |-\n  Only line')), 'Only line');
  assert.equal(frontmatterDescription(fm('description: Plain start\n  continued here')), 'Plain start continued here');
  assert.equal(frontmatterDescription(fm("description: 'Jon''s helper'")), "Jon's helper");
  assert.equal(frontmatterDescription(fm('description: >-')), null);
  assert.equal(frontmatterDescription(fm('description: >-\n  ' + 'a'.repeat(400))).length, 300);
});

test('agentName prefers the frontmatter name over the filename', () => {
  assert.equal(frontmatterField('---\nname: "reviewer"\ndescription: x\n---\n', 'name'), 'reviewer');
  assert.equal(frontmatterField('---\nnickname: a\n---\n', 'name'), null);
  assert.equal(frontmatterField('---\nname:\n---\n', 'name'), null);
  assert.equal(frontmatterField('name: outside\n', 'name'), null);
  assert.equal(frontmatterField('---\ndescription: x\n---\nname: in body\n', 'name'), null);
  assert.equal(agentName('code-reviewer.md', '---\nname: reviewer\n---\nbody'), 'reviewer');
  assert.equal(agentName('code-reviewer.md', '---\ndescription: no name\n---\n'), 'code-reviewer');
  assert.equal(agentName('code-reviewer.md', null), 'code-reviewer');
});

test('listAgents and listSkills read names and descriptions, tolerate missing dirs', async () => {
  const tmp = fsSync.mkdtempSync(pathMod.join(osMod.tmpdir(), 'dash-md-'));
  fsSync.mkdirSync(pathMod.join(tmp, 'agents'));
  fsSync.writeFileSync(pathMod.join(tmp, 'agents', 'reviewer.md'), '---\ndescription: Reviews code\n---\n');
  fsSync.writeFileSync(pathMod.join(tmp, 'agents', 'code-checker.md'), '---\nname: checker\ndescription: Checks\n---\n');
  fsSync.writeFileSync(pathMod.join(tmp, 'agents', 'notes.txt'), 'ignored');
  fsSync.mkdirSync(pathMod.join(tmp, 'skills', 'tdd'), { recursive: true });
  fsSync.writeFileSync(pathMod.join(tmp, 'skills', 'tdd', 'SKILL.md'), '---\ndescription: Red green\n---\n');
  fsSync.mkdirSync(pathMod.join(tmp, 'skills', 'empty'));
  const agents = await listAgents(pathMod.join(tmp, 'agents'));
  assert.deepEqual(agents, [{ name: 'checker', description: 'Checks' }, { name: 'reviewer', description: 'Reviews code' }]);
  const skills = await listSkills(pathMod.join(tmp, 'skills'));
  assert.deepEqual(skills, [{ name: 'tdd', description: 'Red green' }]);
  assert.deepEqual(await listAgents(pathMod.join(tmp, 'nope')), []);
  assert.deepEqual(await listSkills(pathMod.join(tmp, 'agents', 'reviewer.md')), []); // a file, not a dir
  fsSync.rmSync(tmp, { recursive: true, force: true });
});

// --- toolset resolvers ---
const { parseDenyRules, resolvePlugins, resolveAgents, resolveSkills, pluginShortName } = require('../lib/toolset');

function scopesOf(partial) {
  return { managed: null, local: null, project: null, user: null, ...partial };
}

test('parseDenyRules reads Agent/Task/Skill rules, tolerates spaces, quotes, and junk', () => {
  const r = parseDenyRules(['Agent(reviewer)', 'Task( planner )', 'Skill("tdd")', "Agent('x')", 'Bash(rm:*)', 42, null]);
  assert.deepEqual([...r.agents].sort(), ['planner', 'reviewer', 'x']);
  assert.deepEqual([...r.skills], ['tdd']);
  assert.deepEqual([...parseDenyRules(undefined).agents], []);
  assert.deepEqual([...parseDenyRules('Agent(a)').agents], []); // not an array
});

test('pluginShortName strips the marketplace suffix', () => {
  assert.equal(pluginShortName('ecc@claude-plugins-official'), 'ecc');
  assert.equal(pluginShortName('bare'), 'bare');
});

test('resolvePlugins: local overrides project overrides user; unmentioned installed is off/default; mentioned-not-installed is listed', () => {
  const rows = [
    { id: 'a@m', name: 'a', installed: true, enabled: true, stale: false, installPath: '/p/a' },
    { id: 'b@m', name: 'b', installed: true, enabled: false, stale: true, installPath: '/p/b' },
    { id: 'c@m', name: 'c', installed: true, enabled: false, stale: false, installPath: '/p/c' },
  ];
  const scopes = scopesOf({
    user: { enabledPlugins: { 'a@m': true, 'b@m': true, 'ghost@m': true } },
    project: { enabledPlugins: { 'b@m': false } },
    local: { enabledPlugins: { 'a@m': false } },
  });
  const out = resolvePlugins(rows, scopes);
  const by = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.equal(by.a.enabled, false); assert.equal(by.a.decidedBy, 'local');
  assert.equal(by.b.enabled, false); assert.equal(by.b.decidedBy, 'project');
  assert.equal(by.c.enabled, false); assert.equal(by.c.decidedBy, 'default');
  assert.equal(by.ghost.enabled, true); assert.equal(by.ghost.decidedBy, 'user'); assert.equal(by.ghost.installed, false);
  assert.equal(by.a.kind, 'plugin'); assert.equal(by.a.source, 'user'); assert.equal(by.a.pluginId, 'a@m');
  assert.deepEqual(out.map((r) => r.name), ['ghost', 'a', 'b', 'c']); // enabled first, then name
});

test('resolvePlugins: a managed scope beats everything; null scopes are fine', () => {
  const rows = [{ id: 'a@m', name: 'a', installed: true, enabled: true, stale: false, installPath: null }];
  const out = resolvePlugins(rows, scopesOf({ managed: { enabledPlugins: { 'a@m': false } }, local: { enabledPlugins: { 'a@m': true } } }));
  assert.equal(out[0].enabled, false); assert.equal(out[0].decidedBy, 'managed');
  assert.equal(resolvePlugins(rows, scopesOf({}))[0].decidedBy, 'default');
});

test('resolveAgents: project shadows user shadows plugin; deny in any scope wins at the highest scope', () => {
  const candidates = [
    { name: 'reviewer', source: 'plugin', pluginId: 'ecc@m', description: 'plugin one' },
    { name: 'reviewer', source: 'user', pluginId: null, description: 'user one' },
    { name: 'reviewer', source: 'project', pluginId: null, description: 'project one' },
    { name: 'planner', source: 'user', pluginId: null, description: null },
    { name: 'scout', source: 'plugin', pluginId: 'ecc@m', description: null },
  ];
  const scopes = scopesOf({
    user: { permissions: { deny: ['Agent(planner)'] } },
    local: { permissions: { deny: ['Task(planner)', 'Agent(ecc:scout)'] } },
  });
  const out = resolveAgents(candidates, scopes);
  const by = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.equal(by.reviewer.source, 'project');
  assert.equal(by.reviewer.description, 'project one');
  assert.deepEqual(by.reviewer.shadowed, ['user', 'plugin:ecc']);
  assert.equal(by.reviewer.enabled, true); assert.equal(by.reviewer.decidedBy, 'default');
  assert.equal(by.planner.enabled, false); assert.equal(by.planner.decidedBy, 'local'); // highest scope that denies
  assert.equal(by.scout.enabled, false); assert.equal(by.scout.decidedBy, 'local'); // namespaced match
  assert.equal(by.scout.pluginId, 'ecc@m'); assert.equal(by.scout.source, 'plugin');
  assert.deepEqual(out.map((r) => r.name), ['reviewer', 'planner', 'scout']); // enabled first, then name
});

test('resolveAgents: a deny on a shadowed name disables the winner, never falls back to the loser', () => {
  const out = resolveAgents([
    { name: 'x', source: 'project', pluginId: null, description: null },
    { name: 'x', source: 'plugin', pluginId: 'p@m', description: null },
  ], scopesOf({ project: { permissions: { deny: ['Agent(x)'] } } }));
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'project'); assert.equal(out[0].enabled, false); assert.deepEqual(out[0].shadowed, ['plugin:p']);
});

test('resolveSkills: overrides by highest scope, deny rules, plugin skills follow the plugin', () => {
  const candidates = [
    { name: 'tdd', source: 'project', pluginId: null, description: null },
    { name: 'brainstorm', source: 'user', pluginId: null, description: null },
    { name: 'quiet', source: 'user', pluginId: null, description: null },
    { name: 'denied', source: 'user', pluginId: null, description: null },
    { name: 'plug-on', source: 'plugin', pluginId: 'on@m', description: null },
    { name: 'plug-off', source: 'plugin', pluginId: 'off@m', description: null },
  ];
  const scopes = scopesOf({
    user: { skillOverrides: { tdd: 'off', brainstorm: 'name-only' } },
    local: { skillOverrides: { tdd: 'on' }, permissions: { deny: ['Skill(denied)'] } },
  });
  const pluginRows = [
    { name: 'on', pluginId: 'on@m', enabled: true }, { name: 'off', pluginId: 'off@m', enabled: false },
  ];
  const out = resolveSkills(candidates, scopes, pluginRows);
  const by = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.equal(by.tdd.enabled, true); assert.equal(by.tdd.decidedBy, 'local'); assert.equal(by.tdd.mode, 'on');
  assert.equal(by.brainstorm.enabled, true); assert.equal(by.brainstorm.mode, 'name-only'); assert.equal(by.brainstorm.decidedBy, 'user');
  assert.equal(by.quiet.enabled, true); assert.equal(by.quiet.decidedBy, 'default'); assert.equal(by.quiet.mode, null);
  assert.equal(by.denied.enabled, false); assert.equal(by.denied.decidedBy, 'local');
  assert.equal(by['plug-on'].enabled, true); assert.equal(by['plug-on'].decidedBy, 'plugin');
  assert.equal(by['plug-off'].enabled, false); assert.equal(by['plug-off'].decidedBy, 'plugin');
  assert.equal(by.tdd.kind, 'skill');
});

test('resolveSkills: a Skill deny disables a plugin skill by bare or namespaced name', () => {
  const out = resolveSkills([
    { name: 'a', source: 'plugin', pluginId: 'p@m' },
    { name: 'b', source: 'plugin', pluginId: 'p@m' },
  ], { managed: null, local: { permissions: { deny: ['Skill(a)', 'Skill(p:b)'] } }, project: null, user: null },
  [{ pluginId: 'p@m', enabled: true }]);
  assert.equal(out.length, 2);
  for (const r of out) { assert.equal(r.enabled, false); assert.equal(r.decidedBy, 'local'); }
});

// --- toolset: mcp, audit, recipes ---
const { resolveMcp, auditToolset, recipeFor } = require('../lib/toolset');

test('resolveMcp keeps global rows and rows used by this project, with disabledIn applied', () => {
  const root = '/Users/me/proj';
  const mcp = [
    { name: 'gh', scope: 'global', projects: [], disabledIn: [], needsAuth: false, active: true },
    { name: 'db', scope: 'project', projects: [root], disabledIn: [root], needsAuth: true, active: false },
    { name: 'other', scope: 'project', projects: ['/Users/me/other'], disabledIn: [], needsAuth: false, active: true },
    { name: 'shared', scope: 'mcp.json', projects: ['/users/ME/PROJ'], disabledIn: [], needsAuth: false, active: true },
  ];
  const out = resolveMcp(mcp, root);
  assert.deepEqual(out.map((r) => r.name), ['gh', 'shared', 'db']); // enabled first, then name
  const by = Object.fromEntries(out.map((r) => [r.name, r]));
  assert.equal(by.gh.enabled, true); assert.equal(by.gh.source, 'global'); assert.equal(by.gh.decidedBy, 'default');
  assert.equal(by.db.enabled, false); assert.equal(by.db.decidedBy, 'claude.json'); assert.equal(by.db.needsAuth, true);
  assert.equal(by.shared.source, 'mcp.json'); assert.equal(by.db.kind, 'mcp');
});

test('auditToolset produces one finding per condition', () => {
  const ts = {
    plugins: [
      { name: 'ghost', kind: 'plugin', enabled: true, installed: false, stale: false, decidedBy: 'user' },
      { name: 'old', kind: 'plugin', enabled: true, installed: true, stale: true, decidedBy: 'user' },
      { name: 'fine', kind: 'plugin', enabled: true, installed: true, stale: false, decidedBy: 'user' },
    ],
    agents: [
      { name: 'r', kind: 'agent', enabled: true, source: 'project', shadowed: ['plugin:ecc'], decidedBy: 'default' },
    ],
    skills: [],
    mcp: [{ name: 'gh', kind: 'mcp', enabled: true, needsAuth: true }],
    denyUnmatched: { agents: ['vanished'], skills: [] },
  };
  const f = auditToolset(ts, ['.claude/settings.local.json']);
  const texts = f.map((x) => x.text);
  assert.ok(texts.some((t) => t.includes('ghost') && t.includes('not installed')), texts);
  assert.ok(texts.some((t) => t.includes('old') && t.includes('stale')), texts);
  assert.ok(texts.some((t) => t.includes('gh') && t.includes('needs auth')), texts);
  assert.ok(texts.some((t) => t.includes('vanished') && t.includes('deny')), texts);
  assert.ok(texts.some((t) => t.includes('r') && t.includes('shadows')), texts);
  assert.ok(texts.some((t) => t.includes('settings.local.json') && t.includes('unreadable')), texts);
  assert.equal(f.filter((x) => x.level === 'warn').length, 5);
  assert.equal(f.find((x) => x.text.includes('shadows')).level, 'info');
  assert.deepEqual(auditToolset({ plugins: [], agents: [], skills: [], mcp: [], denyUnmatched: { agents: [], skills: [] } }), []);
});

test('recipeFor gives a settings.local.json snippet for plugins, agents, skills and a sentence for MCP', () => {
  const root = '/p';
  const plugOn = recipeFor({ kind: 'plugin', pluginId: 'ecc@m', enabled: true }, root);
  assert.equal(plugOn.target, '.claude/settings.local.json');
  assert.deepEqual(JSON.parse(plugOn.text), { enabledPlugins: { 'ecc@m': false } });
  assert.ok(plugOn.label.toLowerCase().includes('disable'));
  const plugOff = recipeFor({ kind: 'plugin', pluginId: 'ecc@m', enabled: false }, root);
  assert.deepEqual(JSON.parse(plugOff.text), { enabledPlugins: { 'ecc@m': true } });
  const agentOn = recipeFor({ kind: 'agent', name: 'reviewer', source: 'plugin', pluginId: 'ecc@m', enabled: true }, root);
  assert.deepEqual(JSON.parse(agentOn.text), { permissions: { deny: ['Agent(ecc:reviewer)'] } });
  const agentOff = recipeFor({ kind: 'agent', name: 'planner', source: 'user', pluginId: null, enabled: false, decidedBy: 'local' }, root);
  assert.ok(agentOff.text.includes('Agent(planner)') && agentOff.text.includes('.claude/settings.local.json'), agentOff.text);
  assert.equal(agentOff.target, '.claude/settings.local.json');
  const agentOffUser = recipeFor({ kind: 'agent', name: 'planner', source: 'user', pluginId: null, enabled: false, decidedBy: 'user' }, root);
  assert.ok(agentOffUser.text.includes('user settings'), agentOffUser.text);
  const skill = recipeFor({ kind: 'skill', name: 'tdd', source: 'user', enabled: true }, root);
  assert.deepEqual(JSON.parse(skill.text), { skillOverrides: { tdd: 'off' } });
  const pskill = recipeFor({ kind: 'skill', name: 'x', source: 'plugin', pluginId: 'ecc@m', enabled: true }, root);
  assert.deepEqual(JSON.parse(pskill.text), { enabledPlugins: { 'ecc@m': false } }); // plugin skills flip via the plugin
  const pskillDenyLocal = recipeFor({ kind: 'skill', name: 'x', source: 'plugin', pluginId: 'ecc@m', enabled: false, decidedBy: 'local' }, root);
  assert.ok(pskillDenyLocal.text.includes('Skill(ecc:x)') && pskillDenyLocal.text.includes('.claude/settings.local.json'), pskillDenyLocal.text);
  const pskillDenyUser = recipeFor({ kind: 'skill', name: 'x', source: 'plugin', pluginId: 'ecc@m', enabled: false, decidedBy: 'user' }, root);
  assert.ok(pskillDenyUser.text.includes('user settings'), pskillDenyUser.text);
  const mcp = recipeFor({ kind: 'mcp', name: 'gh', source: 'global', enabled: true }, root);
  assert.ok(mcp.text.startsWith('Run /mcp inside a Claude session in this project and toggle gh'), mcp.text);
  assert.equal(mcp.target, 'a Claude session in this project');
  const mj = recipeFor({ kind: 'mcp', name: 'shared', source: 'mcp.json', enabled: true }, root);
  assert.deepEqual(JSON.parse(mj.text), { disabledMcpjsonServers: ['shared'] });
});

// --- toolset readers (with injected I/O) ---
const { readScopes, collectCandidates, denyUnmatched } = require('../lib/toolset');

test('readScopes maps the four files to scopes, flags invalid JSON, treats missing as null', async () => {
  const seen = [];
  const reader = async (raw) => {
    const abs = raw.replace(/\\/g, '/'); // path.join uses backslashes on Windows
    seen.push(abs);
    if (abs.endsWith('managed-settings.json')) return 'missing';
    if (abs.endsWith('/.claude/settings.local.json')) return 'invalid';
    if (abs.endsWith('/.claude/settings.json') && abs.startsWith('/p/')) return { enabledPlugins: { 'a@m': true } };
    return { permissions: { deny: ['Agent(x)'] } }; // user
  };
  const r = await readScopes('/p', reader);
  assert.equal(r.scopes.managed, null);
  assert.equal(r.scopes.local, null);
  assert.deepEqual(r.scopes.project, { enabledPlugins: { 'a@m': true } });
  assert.deepEqual(r.scopes.user, { permissions: { deny: ['Agent(x)'] } });
  assert.deepEqual(r.files, { managed: false, local: true, project: true, user: true });
  assert.deepEqual(r.unreadable, ['.claude/settings.local.json']);
  assert.ok(seen.some((p) => p === '/p/.claude/settings.local.json'));
  assert.ok(seen.some((p) => p === '/p/.claude/settings.json'));
});

test('readScopes survives a reader that throws', async () => {
  const r = await readScopes('/p', async () => { throw new Error('boom'); });
  assert.deepEqual(r.scopes, { managed: null, local: null, project: null, user: null });
  assert.equal(r.unreadable.length, 0);
});

test('collectCandidates gathers project, user, and enabled-plugin agents and skills; tolerates failing listers', async () => {
  const calls = [];
  const listers = {
    listAgents: async (raw) => {
      const dir = raw.replace(/\\/g, '/'); // path.join uses backslashes on Windows
      calls.push(dir);
      if (dir === '/p/.claude/agents') return [{ name: 'local-agent', description: 'd' }];
      if (dir.endsWith('/.claude/agents')) return [{ name: 'user-agent', description: null }];
      if (dir === '/plug/on/agents') return [{ name: 'plug-agent', description: null }];
      throw new Error('unreadable');
    },
    listSkills: async (raw) => {
      const dir = raw.replace(/\\/g, '/');
      if (dir === '/p/.claude/skills') return [{ name: 'local-skill', description: null }];
      if (dir === '/plug/on/skills') return [{ name: 'plug-skill', description: null }];
      return [];
    },
  };
  const pluginRows = [
    { pluginId: 'on@m', enabled: true, installed: true, installPath: '/plug/on' },
    { pluginId: 'off@m', enabled: false, installed: true, installPath: '/plug/off' },
    { pluginId: 'nopath@m', enabled: true, installed: true, installPath: null },
  ];
  const c = await collectCandidates('/p', pluginRows, listers);
  assert.deepEqual(c.agents.map((a) => `${a.source}:${a.name}`).sort(), ['plugin:plug-agent', 'project:local-agent', 'user:user-agent']);
  assert.equal(c.agents.find((a) => a.source === 'plugin').pluginId, 'on@m');
  assert.deepEqual(c.skills.map((s) => `${s.source}:${s.name}`).sort(), ['plugin:plug-skill', 'project:local-skill']);
  assert.ok(!calls.includes('/plug/off/agents'), 'disabled plugins are not listed');
  assert.ok(!calls.some((d) => d.startsWith('null')), 'missing installPath is skipped');
});

test('denyUnmatched lists deny-rule names that no row defines', () => {
  const scopes = { managed: null, local: { permissions: { deny: ['Agent(ghost)', 'Agent(ecc:scout)', 'Skill(none)'] } }, project: null, user: { permissions: { deny: ['Agent(real)'] } } };
  const agents = [{ name: 'real', source: 'user', pluginId: null }, { name: 'scout', source: 'plugin', pluginId: 'ecc@m' }];
  const skills = [{ name: 'tdd', source: 'user' }];
  assert.deepEqual(denyUnmatched(scopes, agents, skills), { agents: ['ghost'], skills: ['none'] });
});

// --- reveal a settings file ---
const { revealTarget, revealCommand } = require('../lib/opener');

test('revealTarget maps the three allowed keys and rejects everything else', () => {
  assert.equal(revealTarget('local'), '.claude/settings.local.json');
  assert.equal(revealTarget('project'), '.claude/settings.json');
  assert.equal(revealTarget('mcpJson'), '.mcp.json');
  assert.equal(revealTarget('../../etc/passwd'), null);
  assert.equal(revealTarget(''), null);
  assert.equal(revealTarget(undefined), null);
  assert.equal(revealTarget('LOCAL'), null);
  assert.equal(revealTarget('constructor'), null);
});

test('revealCommand is per platform and never interpolates into a shell string', () => {
  assert.deepEqual(revealCommand('darwin', '/p/.claude/settings.json'), ['open', ['-R', '/p/.claude/settings.json']]);
  assert.deepEqual(revealCommand('win32', 'C:/p/.mcp.json'), ['explorer', ['/select,C:/p/.mcp.json']]);
  assert.deepEqual(revealCommand('linux', '/p/.claude/settings.json'), ['xdg-open', ['/p/.claude']]);
  const [, args] = revealCommand('darwin', "/p/it's; rm -rf /");
  assert.equal(args[1], "/p/it's; rm -rf /"); // passed as one argv entry, untouched
});

// --- Ghostty tabs ---
test('ghosttyTabArgs passes cwd and command as argv, never inside the script', () => {
  const { ghosttyTabArgs } = require('../lib/opener');
  const cwd = `/Users/j/it's "odd"; rm -rf ~`;
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const args = ghosttyTabArgs(cwd, `claude --resume ${id}`);
  assert.equal(args.length, 4);
  assert.equal(args[0], '-e');
  assert.ok(args[1].startsWith('on run argv'));
  assert.ok(args[1].includes('new tab with configuration'));
  assert.ok(!args[1].includes(cwd) && !args[1].includes(id));
  assert.equal(args[2], cwd);
  assert.equal(args[3], `zsh -ilc 'claude --resume ${id}'`);
  assert.equal(ghosttyTabArgs('/p', 'claude')[3], "zsh -ilc 'claude'");
  assert.ok(!args[3].startsWith('shell:'), 'Ghostty execs the command line as-is (#30)');
});

// --- toolset: final-review fixes ---
{
  const tsm = require('../lib/toolset');

  test('denyUnmatched honours namespaced Skill(plugin:name) rules for plugin skills', () => {
    const scopes = { local: { permissions: { deny: ['Skill(p:b)'] } } };
    const out = tsm.denyUnmatched(scopes, [], [{ name: 'b', source: 'plugin', pluginId: 'p@m' }]);
    assert.deepEqual(out.skills, []);
  });

  test('recipeFor: a deny-disabled user skill is told to remove the deny entry', () => {
    const scopes = { local: { permissions: { deny: ['Skill(x)'] } } };
    const [row] = tsm.resolveSkills([{ name: 'x', source: 'user' }], scopes, []);
    assert.equal(row.enabled, false);
    assert.equal(row.deniedBy, 'local');
    const rec = tsm.recipeFor(row, '/p');
    assert.ok(rec.text.includes('Skill(x)') && rec.text.includes('.claude/settings.local.json'), rec.text);
  });

  test('recipeFor: an override-off skill still gets the skillOverrides "on" snippet', () => {
    const scopes = { local: { skillOverrides: { x: 'off' } } };
    const [row] = tsm.resolveSkills([{ name: 'x', source: 'user' }], scopes, []);
    assert.equal(row.enabled, false);
    assert.equal(row.deniedBy, null);
    const rec = tsm.recipeFor(row, '/p');
    assert.deepEqual(JSON.parse(rec.text), { skillOverrides: { x: 'on' } });
  });

  const mroot = '/Users/me/proj';
  const mrow = (disabledIn = []) => [{ name: 'srv', scope: 'mcp.json', projects: [mroot], disabledIn, needsAuth: false }];

  test('resolveMcp: a settings veto turns an .mcp.json server off, and the recipe removes the veto', () => {
    const [r] = tsm.resolveMcp(mrow(), mroot, { local: { disabledMcpjsonServers: ['srv'] } });
    assert.equal(r.enabled, false);
    assert.equal(r.decidedBy, 'local');
    const rec = tsm.recipeFor(r, mroot);
    assert.equal(rec.text, 'Remove "srv" from disabledMcpjsonServers in .claude/settings.local.json.');
  });

  test('resolveMcp: enabledMcpjsonServers approves an .mcp.json server disabled in claude.json', () => {
    const [r] = tsm.resolveMcp(mrow([mroot]), mroot, { project: { enabledMcpjsonServers: ['srv'] } });
    assert.equal(r.enabled, true);
    assert.equal(r.decidedBy, 'project');
  });

  test('resolveMcp: enableAllProjectMcpServers approves', () => {
    const [r] = tsm.resolveMcp(mrow([mroot]), mroot, { user: { enableAllProjectMcpServers: true } });
    assert.equal(r.enabled, true);
    assert.equal(r.decidedBy, 'user');
  });

  test('resolveMcp: a veto beats an approval at a lower scope, and non-arrays are ignored', () => {
    const scopes = { local: { disabledMcpjsonServers: ['srv'] }, user: { enabledMcpjsonServers: ['srv'] } };
    const [r] = tsm.resolveMcp(mrow(), mroot, scopes);
    assert.equal(r.enabled, false);
    assert.equal(r.decidedBy, 'local');
    const [q] = tsm.resolveMcp(mrow(), mroot, { local: { disabledMcpjsonServers: 'srv' } });
    assert.equal(q.enabled, true);
  });

  test('resolveMcp: omitting scopes keeps the disabledIn behaviour', () => {
    const [r] = tsm.resolveMcp(mrow([mroot]), mroot);
    assert.equal(r.enabled, false);
    assert.equal(r.decidedBy, 'claude.json');
  });
}

// --- context window sizes ---
const { contextWindow } = require('../lib/pricing');

test('contextWindow: 1M for current families, 200K for Haiku 4.5, older and unknown', () => {
  for (const id of ['claude-fable-5-1', 'claude-mythos-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8',
    'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-5-5',
    'opus', 'sonnet', 'haiku', 'us.anthropic.claude-sonnet-4-6-v1:0', 'claude-opus-4-8@20260101']) {
    assert.equal(contextWindow(id), 1_000_000, id);
  }
  for (const id of ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-5', 'claude-opus-4-5', 'claude-3-5-haiku', 'mystery', '', null, undefined]) {
    assert.equal(contextWindow(id), 200_000, String(id));
  }
});

// --- scanner: context size and tool counts ---
const { TOOL_RING } = require('../lib/transcripts');

function toolUseLine({ id, model = 'claude-opus-5-5', usage, blocks }) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: AUG10,
    message: { id, model, usage, content: blocks },
  });
}
function toolResultLine(results) {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: results } });
}
const U = { input_tokens: 10, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 2_000, output_tokens: 50 };

test('scanLine records the prompt size of the latest assistant message once per message id', () => {
  const scan = freshScan();
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'text', text: 'hi' }] }), scan);
  assert.deepEqual(scan.lastContext && { tokens: scan.lastContext.tokens, model: scan.lastContext.model },
    { tokens: 402_010, model: 'claude-opus-5-5' });
  // a second record of the same message (next content block) does not move it or double count usage
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] }), scan);
  assert.equal(scan.lastContext.tokens, 402_010);
  assert.equal(scan.usage['claude-opus-5-5'].cacheRead, 400_000);
  const U2 = { ...U, cache_read_input_tokens: 500_000 };
  scanLine(toolUseLine({ id: 'm2', usage: U2, blocks: [] }), scan);
  assert.equal(scan.lastContext.tokens, 502_010);
});

test('scanLine counts tool_use blocks by name across records sharing a message id, each id once', () => {
  const scan = freshScan();
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] }), scan);
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't2', name: 'Read', input: {} }] }), scan);
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] }), scan); // replayed line
  assert.deepEqual(scan.tools, { Bash: { count: 1, errors: 0 }, Read: { count: 1, errors: 0 } });
});

test('scanLine attributes failed tool results by id; unknown ids land in "(unknown)"', () => {
  const scan = freshScan();
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] }), scan);
  scanLine(toolResultLine([{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'boom' }]), scan);
  scanLine(toolResultLine([{ type: 'tool_result', tool_use_id: 'never-seen', is_error: true, content: 'x' }]), scan);
  scanLine(toolResultLine([{ type: 'tool_result', tool_use_id: 't1', content: 'fine' }]), scan); // not an error
  assert.deepEqual(scan.tools.Bash, { count: 1, errors: 1 });
  assert.deepEqual(scan.tools['(unknown)'], { count: 0, errors: 1 });
});

test('the tool id ring keeps the last TOOL_RING ids; older ids fall to "(unknown)"', () => {
  const scan = freshScan();
  for (let i = 0; i < TOOL_RING + 5; i++) {
    scanLine(toolUseLine({ id: `m${i}`, usage: U, blocks: [{ type: 'tool_use', id: `t${i}`, name: 'Grep', input: {} }] }), scan);
  }
  assert.equal(scan.toolIds.length, TOOL_RING);
  scanLine(toolResultLine([{ type: 'tool_result', tool_use_id: 't0', is_error: true }]), scan); // evicted
  scanLine(toolResultLine([{ type: 'tool_result', tool_use_id: `t${TOOL_RING + 4}`, is_error: true }]), scan); // newest
  assert.equal(scan.tools.Grep.count, TOOL_RING + 5);
  assert.equal(scan.tools.Grep.errors, 1);
  assert.equal(scan.tools['(unknown)'].errors, 1);
});

test('scanLine still buckets your reply time: a tool-result record does not consume the pending assistant mark', () => {
  const scan = freshScan();
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] }), scan);
  const pending = scan.lastAssistantTs;
  scanLine(toolResultLine([{ type: 'tool_result', tool_use_id: 't1', is_error: true }]), scan);
  assert.equal(scan.lastAssistantTs, pending);
});

// --- context and tool summaries ---
const { contextSummary, toolSummary } = require('../lib/transcripts');

test('contextSummary rounds tokens to the nearest thousand, caps pct at 100, handles missing input', () => {
  assert.deepEqual(contextSummary({ tokens: 412_345, model: 'claude-opus-5-5' }), { tokens: 412_000, window: 1_000_000, pct: 41 });
  assert.deepEqual(contextSummary({ tokens: 150_499, model: 'claude-haiku-4-5' }), { tokens: 150_000, window: 200_000, pct: 75 });
  assert.deepEqual(contextSummary({ tokens: 300_000, model: 'mystery' }), { tokens: 300_000, window: 200_000, pct: 100 }); // clamped
  assert.equal(contextSummary(null), null);
  assert.equal(contextSummary(undefined), null);
  assert.equal(contextSummary({ tokens: 0, model: 'claude-opus-5-5' }), null);
});

test('toolSummary totals all tools, sorts and caps byName, tolerates missing state', () => {
  const tools = { Bash: { count: 40, errors: 3 }, Read: { count: 90, errors: 0 }, Edit: { count: 40, errors: 1 }, '(unknown)': { count: 0, errors: 2 } };
  const s = toolSummary(tools, 2);
  assert.equal(s.total, 170);
  assert.equal(s.errors, 6);
  assert.deepEqual(s.byName, [{ name: 'Read', count: 90, errors: 0 }, { name: 'Bash', count: 40, errors: 3 }]);
  assert.equal(toolSummary(undefined), null);
  assert.equal(toolSummary({}), null);
});

// --- limit forecast ---
const { WINDOWS, toMs, recordSample, forecastWindow, shouldAlert, durationLabel } = require('../lib/forecast');

test('toMs accepts ISO strings, epoch seconds and epoch ms; null for junk', () => {
  assert.equal(toMs('2026-08-14T01:19:59Z'), Date.parse('2026-08-14T01:19:59Z'));
  assert.equal(toMs(1786660604), 1786660604000);
  assert.equal(toMs('1786660604000'), 1786660604000);
  assert.equal(toMs('2pm'), null);
  assert.equal(toMs(null), null);
});

test('recordSample spaces samples five minutes apart and restarts on a new window or a drop', () => {
  const t0 = Date.parse('2026-10-18T10:00:00Z');
  const reset = '2026-10-18T14:00:00Z';
  let s = recordSample([], 10, reset, t0, 3600_000);
  s = recordSample(s, 11, reset, t0 + 60_000, 3600_000); // too soon
  assert.equal(s.length, 1);
  s = recordSample(s, 12, reset, t0 + 5 * 60_000, 3600_000);
  assert.equal(s.length, 2);
  assert.equal(recordSample(s, 3, reset, t0 + 10 * 60_000, 3600_000).length, 1); // dropped: new window
  assert.equal(recordSample(s, 20, '2026-10-18T19:00:00Z', t0 + 10 * 60_000, 3600_000).length, 1); // new resetsAt
  assert.equal(recordSample(s, null, reset, t0 + 10 * 60_000, 3600_000), s);
  assert.equal(recordSample(s, 30, reset, t0 + 2 * 3600_000, 3600_000).length, 1); // old ones pruned
});

test('forecastWindow falls back to the average since the window opened', () => {
  const reset = Date.parse('2026-10-18T15:00:00Z'); // 5h window opened 10:00
  const now = Date.parse('2026-10-18T12:00:00Z'); // 2h in, 60% used -> 30%/h
  const f = forecastWindow({ ...WINDOWS.session, utilization: 60, resetsAt: reset, now });
  assert.equal(f.basis, 'average');
  assert.equal(f.projected, 150);
  assert.equal(f.hitAt, Date.parse('2026-10-18T13:20:00Z'));
  assert.equal(f.resetsAt, reset);
});

test('forecastWindow prefers the recent pace, and says nothing hits when the reset comes first', () => {
  const reset = Date.parse('2026-10-18T15:00:00Z');
  const now = Date.parse('2026-10-18T12:00:00Z');
  const samples = [{ at: now - 30 * 60_000, utilization: 58, resetsAt: reset }]; // 4%/h lately
  const f = forecastWindow({ ...WINDOWS.session, utilization: 60, resetsAt: reset, samples, now });
  assert.equal(f.basis, 'recent');
  assert.equal(f.hitAt, null);
  assert.equal(f.projected, 72);
});

test('forecastWindow returns null too early, past reset, or without data; hitAt is rounded at 100%', () => {
  const reset = Date.parse('2026-10-18T15:00:00Z');
  assert.equal(forecastWindow({ ...WINDOWS.session, utilization: 5, resetsAt: reset, now: Date.parse('2026-10-18T10:05:00Z') }), null);
  assert.equal(forecastWindow({ ...WINDOWS.session, utilization: 50, resetsAt: reset, now: reset + 1 }), null);
  assert.equal(forecastWindow({ ...WINDOWS.session, utilization: null, resetsAt: reset, now: reset - 3600_000 }), null);
  assert.equal(forecastWindow({ ...WINDOWS.session, utilization: 40, resetsAt: '2pm', now: reset - 3600_000 }), null);
  const full = forecastWindow({ ...WINDOWS.session, utilization: 100, resetsAt: reset, now: Date.parse('2026-10-18T13:03:10Z') });
  assert.equal(full.hitAt, Date.parse('2026-10-18T13:00:00Z'));
});

test('shouldAlert needs a hit before reset, at least 50% used, under 100%, once per window', () => {
  const f = { hitAt: 1, utilization: 60, resetsAt: 99 };
  assert.equal(shouldAlert(f, null), true);
  assert.equal(shouldAlert(f, 99), false);
  assert.equal(shouldAlert({ ...f, utilization: 40 }, null), false);
  assert.equal(shouldAlert({ ...f, utilization: 100 }, null), false);
  assert.equal(shouldAlert({ ...f, hitAt: null }, null), false);
  assert.equal(shouldAlert(null, null), false);
});

test('durationLabel reads as minutes, hours, or days', () => {
  assert.equal(durationLabel(35 * 60_000), '35m');
  assert.equal(durationLabel(70 * 60_000), '1h 10m');
  assert.equal(durationLabel(3 * 3600_000), '3h');
  assert.equal(durationLabel(52 * 3600_000), '2d 4h');
  assert.equal(durationLabel(-5), '0m');
});

// --- share card plan value ---
const { planValue } = require('../lib/pricing');

test('planValue gives a weekly price and multiple on known subscriptions only', () => {
  assert.deepEqual(planValue({ label: 'Max 20x', billing: 'stripe_subscription' }, 143.2), { label: 'Max 20x', weeklyPrice: 46.15, multiple: 3.1 });
  assert.deepEqual(planValue({ label: 'Pro', billing: null }, 0), { label: 'Pro', weeklyPrice: 4.62, multiple: null });
  assert.deepEqual(planValue({ label: 'Team', billing: null }, 50), { label: 'Team', weeklyPrice: null, multiple: null });
  assert.equal(planValue({ label: 'API', billing: 'api' }, 50), null);
  assert.equal(planValue(null, 50), null);
});

// --- statusline ---
const { formatStatusline } = require('../lib/statusline');

test('formatStatusline without the dashboard shows model, context, 5h limit and cost', () => {
  const input = { session_id: 'me', model: { display_name: 'Opus 5.5' }, context_window: { used_percentage: 41.4 }, rate_limits: { five_hour: { used_percentage: 23 }, seven_day: { used_percentage: 12 } }, cost: { total_cost_usd: 3.204 } };
  assert.equal(formatStatusline(input, null, { color: false }), 'Opus 5.5 · ctx 41% · 5h 23% · $3.20');
});

test('formatStatusline adds other waiting sessions and the forecast from the dashboard', () => {
  const hitAt = new Date(2026, 9, 18, 15, 40).getTime();
  const input = { session_id: 'me', model: { display_name: 'Opus 5.5' }, rate_limits: { five_hour: { used_percentage: 64 }, seven_day: { used_percentage: 55 } } };
  const state = {
    liveSessions: [{ sessionId: 'me', status: 'waiting', projectName: 'Self' }, { sessionId: 'a', status: 'waiting', projectName: 'Acme' }, { sessionId: 'b', status: 'busy' }],
    forecast: { session: { hitAt }, week: { hitAt: null } },
  };
  const time = new Date(hitAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  assert.equal(formatStatusline(input, state, { color: false }), `❯ Acme needs you · Opus 5.5 · 5h 64% → ${time} · week 55%`);
  state.liveSessions.push({ sessionId: 'c', status: 'waiting', projectName: 'Blog' });
  assert.match(formatStatusline(input, state, { color: false }), /^❯ 2 sessions need you · /);
});

test('formatStatusline tolerates empty input and colours amber only when asked', () => {
  assert.equal(formatStatusline({}, null, { color: false }), '');
  assert.match(formatStatusline({ context_window: { used_percentage: 80 } }, null), /\x1b\[33mctx 80%/);
});

// --- background jobs (Agent View) ---
const { normalizeJob, jobAttention, onlyHereArgs } = require('../lib/jobs');

test('normalizeJob keeps what the board needs and converts ISO times', () => {
  const j = normalizeJob('13668958', {
    state: 'done', detail: "replied 'ok' as asked", name: 'ok reply', intent: 'Reply ok', sessionId: 's1',
    cwd: '/repo', worktreePath: '/repo/.claude/worktrees/bgprobe', worktreeBranch: 'worktree-bgprobe',
    createdAt: '2026-10-18T14:51:38.443Z', updatedAt: '2026-10-18T14:51:46.017Z', tokens: 18, providerEnv: { SECRET: 'x' },
  });
  assert.equal(j.jobId, '13668958');
  assert.equal(j.updatedAt, Date.parse('2026-10-18T14:51:46.017Z'));
  assert.equal(j.worktreeBranch, 'worktree-bgprobe');
  assert.equal('providerEnv' in j, false);
  assert.equal(normalizeJob('x', { state: 'done' }), null); // no session id
  assert.equal(normalizeJob('x', null), null);
});

test('onlyHereArgs excludes the branch by short name (git rejects refs/heads/ here)', () => {
  assert.deepEqual(onlyHereArgs('/wt', 'worktree-a'),
    ['-C', '/wt', 'rev-list', '--count', 'HEAD', '--not', '--exclude=worktree-a', '--branches', '--remotes']);
  assert.deepEqual(onlyHereArgs('/wt', null), ['-C', '/wt', 'rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes']);
});

test('jobAttention flags uncommitted files or branch-only commits, nothing otherwise', () => {
  const job = { jobId: 'j', sessionId: 's', name: 'fix login', worktreePath: '/repo/.claude/worktrees/fix', worktreeBranch: 'worktree-fix' };
  assert.deepEqual(jobAttention(job, { exists: true, changes: 2, onlyHere: 3 }),
    { jobId: 'j', sessionId: 's', name: 'fix login', worktree: 'fix', branch: 'worktree-fix', changes: 2, onlyHere: 3 });
  assert.equal(jobAttention(job, { exists: true, changes: 0, onlyHere: 0 }), null);
  assert.equal(jobAttention(job, { exists: false }), null);
  assert.equal(jobAttention(job, { exists: true, error: true }), null);
  assert.equal(jobAttention(job, undefined), null);
});

// --- cost per commit ---
const { commitCosts } = require('../lib/gitlog');

test('commitCosts splits each session evenly over the commits in its window', () => {
  const H = 3600000;
  const commits = [
    { sha: 'c3', ts: 10 * H },          // inside s2
    { sha: 'c2', ts: 3 * H },           // inside s1
    { sha: 'c1', ts: 2 * H },           // inside s1
    { sha: 'c0', ts: 0.5 * H },         // no session: written by hand
  ];
  const sessions = [
    { sessionId: 's1', title: 'Build it', startedAt: 1.5 * H, lastActivityAt: 3.2 * H, estCost: 6 },
    { sessionId: 's2', title: 'Fix it', startedAt: 9 * H, lastActivityAt: 10.5 * H, estCost: 3 },
    { sessionId: 's3', title: 'Explore', startedAt: 5 * H, lastActivityAt: 6 * H, estCost: 2 }, // no commits
    { sessionId: 's4', title: 'Free', startedAt: 5 * H, lastActivityAt: 6 * H, estCost: 0 },
  ];
  const { commits: out, summary } = commitCosts(commits, sessions);
  assert.equal(out.find((c) => c.sha === 'c1').cost, 3);
  assert.equal(out.find((c) => c.sha === 'c2').cost, 3);
  assert.equal(out.find((c) => c.sha === 'c3').cost, 3);
  assert.equal(out.find((c) => c.sha === 'c0').cost, undefined);
  assert.deepEqual(out.find((c) => c.sha === 'c1').costFrom, [{ sessionId: 's1', title: 'Build it', commits: 2 }]);
  assert.deepEqual(summary, { total: 4, withSession: 3, perCommit: 3, noCommitSpend: 2 });
});

test('commitCosts gives a commit inside two overlapping sessions a share of both', () => {
  const commits = [{ sha: 'a', ts: 1000000 }];
  const sessions = [
    { sessionId: 'x', startedAt: 900000, lastActivityAt: 1100000, estCost: 1 },
    { sessionId: 'y', startedAt: 950000, lastActivityAt: 1050000, estCost: 2 },
  ];
  const { commits: out, summary } = commitCosts(commits, sessions);
  assert.equal(out[0].cost, 3);
  assert.equal(out[0].costFrom.length, 2);
  assert.equal(summary.perCommit, 3);
});

test('commitCosts with no commits or no sessions reports nothing to split', () => {
  assert.deepEqual(commitCosts([], [{ sessionId: 's', startedAt: 1, lastActivityAt: 2, estCost: 5 }]).summary,
    { total: 0, withSession: 0, perCommit: null, noCommitSpend: 0 });
  assert.deepEqual(commitCosts([{ sha: 'a', ts: 5 }], undefined).summary, { total: 1, withSession: 0, perCommit: null, noCommitSpend: 0 });
});

// --- phone view (lib/remote.js) ---
const { pickAddress, mobileState, checkKey, newKey } = require('../lib/remote');

test('pickAddress chooses the home network or the Tailscale address, never loopback', () => {
  const ifaces = {
    lo0: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    utun4: [{ family: 'IPv4', address: '100.101.102.103', internal: false }],
    bridge100: [{ family: 'IPv4', address: '192.168.64.1', internal: false }],
    en0: [{ family: 'IPv6', address: 'fe80::1', internal: false }, { family: 'IPv4', address: '192.168.1.23', internal: false }],
  };
  assert.equal(pickAddress(ifaces, 'lan'), '192.168.1.23'); // en0 beats the bridge
  assert.equal(pickAddress(ifaces, 'tailscale'), '100.101.102.103');
  assert.equal(pickAddress({ lo0: ifaces.lo0 }, 'lan'), null);
  assert.equal(pickAddress({ en0: [{ family: 'IPv4', address: '8.8.8.8', internal: false }] }, 'lan'), null); // public IPs never
  assert.equal(pickAddress({ en0: ifaces.en0 }, 'tailscale'), null);
});

test('checkKey needs the exact Bearer key', () => {
  const k = newKey();
  assert.equal(k.length, 32);
  assert.equal(checkKey(`Bearer ${k}`, k), true);
  assert.equal(checkKey(`Bearer ${k}x`, k), false);
  assert.equal(checkKey(k, k), false);
  assert.equal(checkKey(undefined, k), false);
  assert.equal(checkKey('Bearer ', ''), false);
});

test('mobileState carries only what the phone shows: no paths, ids or transcripts', () => {
  const out = mobileState({
    generatedAt: 5,
    liveSessions: [
      { sessionId: 'secret-id', cwd: '/Users/me/private', projectPath: '/Users/me/private', projectName: 'Acme', title: 'Checkout',
        status: 'waiting', waitingReason: { kind: 'permission', text: 'Bash rm -rf build' }, waitingMin: 70, quietMin: null,
        startedAt: 1, estCost: 2.5, context: { pct: 41 }, background: { jobId: 'j' }, resumeCommand: 'cd /Users/me/private && claude --resume x' },
      { projectName: 'Blog', title: 'Migrate', status: 'busy', waitingReason: null, context: null, background: null },
    ],
    quota: { utilization: 64, weeklyUtilization: 52, stale: false },
    forecast: { session: { hitAt: 99 }, week: null },
  });
  assert.equal(out.waiting, 1);
  assert.deepEqual(out.limits, { session: 64, week: 52, sessionHitAt: 99, weekHitAt: null });
  assert.equal(out.live[0].reason.text, 'Bash rm -rf build');
  assert.equal(out.live[0].background, true);
  const text = JSON.stringify(out);
  for (const leak of ['secret-id', '/Users/me', 'resume']) assert.equal(text.includes(leak), false, leak);
  assert.equal(mobileState({ quota: { utilization: 5, stale: true } }).limits, null);
});

// ---------- hive view ----------
const { actionOf, hiveRoster } = require('../lib/hive');

test('actionOf turns a tool call into a short verb and target, file names only', () => {
  assert.deepEqual(actionOf('Edit', { file_path: '/Users/me/secret/server.js' }), { verb: 'editing', target: 'server.js' });
  assert.deepEqual(actionOf('Bash', { command: 'npm test', description: 'Run the suite' }), { verb: 'running', target: 'Run the suite' });
  assert.deepEqual(actionOf('Bash', { command: 'npm   test' }), { verb: 'running', target: 'npm test' });
  assert.deepEqual(actionOf('WebFetch', { url: 'https://www.example.com/a?b' }), { verb: 'reading', target: 'example.com' });
  assert.deepEqual(actionOf('mcp__plugin_playwright_playwright__browser_click', {}), { verb: 'using', target: 'playwright playwright' });
  assert.deepEqual(actionOf('TodoWrite', null), { verb: 'updating the plan', target: '' });
  assert.equal(actionOf('Bash', { command: 'x'.repeat(200) }).target.length, 48);
});

test('scanLine keeps the latest tool call as lastTool with its timestamp', () => {
  const scan = freshScan();
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a/b/c.md' } }] }), scan);
  scanLine(toolUseLine({ id: 'm1', usage: U, blocks: [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/a/b/d.js' } }] }), scan);
  assert.equal(scan.lastTool.verb, 'editing');
  assert.equal(scan.lastTool.target, 'd.js');
  assert.equal(scan.lastTool.tool, 'Edit');
});

test('hiveRoster ranks by spend, gives the gap, and hands out distinct personalities', () => {
  const now = 10 * 3600000;
  const r = hiveRoster([
    { sessionId: 'a', estCost: 5, burnRate: 4, tools: { total: 300, errors: 0 }, startedAt: 0 },
    { sessionId: 'b', estCost: 40, burnRate: 20, tools: { total: 400, errors: 0 }, startedAt: 0 },
    { sessionId: 'c', estCost: 12.5, burnRate: 30, tools: { total: 10, errors: 0 }, startedAt: now - 60000 },
  ], now);
  assert.deepEqual([r.b.rank, r.c.rank, r.a.rank], [1, 2, 3]);
  assert.equal(r.b.behind, null);
  assert.equal(r.c.behind, 27.5);
  assert.equal(r.b.label, 'the big spender');
  assert.equal(r.c.label, 'the new kid'); // big spender is taken by a higher spender
  assert.equal(r.a.label, 'the grinder');
  assert.equal(hiveRoster([{ sessionId: 'z', estCost: null }], now).z.label, 'the steady one');
});

test('the demo roster matches what hiveRoster would assign', () => {
  const live = require('../lib/demo').demoState().liveSessions;
  const r = hiveRoster(live);
  for (const s of live) assert.deepEqual(s.hive, r[s.sessionId], s.title);
});

// ---------- hall of fame ----------
const { hallOfFame, commitsBySession } = require('../lib/fame');

test('commitsBySession gives a commit to the most recently started session around it', () => {
  const H = 3600000;
  const sessions = [
    { sessionId: 'long', projectPath: '/p', startedAt: 0.5 * H, lastActivityAt: 10 * H },     // resumed, spans everything
    { sessionId: 'short', projectPath: '/p', startedAt: 4 * H, lastActivityAt: 5 * H },
    { sessionId: 'other', projectPath: '/q', startedAt: 4 * H, lastActivityAt: 5 * H },
  ];
  const commits = { '/p': [{ ts: 1 * H }, { ts: 4.5 * H }, { ts: 5 * H + 4 * 60000 }, { ts: 20 * H }] };
  const m = commitsBySession(sessions, commits);
  assert.equal(m.get('long'), 1);
  assert.equal(m.get('short'), 2);   // includes the one inside the 5 minute pad
  assert.equal(m.get('other'), undefined);
});

test('hallOfFame ranks awards, respects the period and minimums, and skips empty awards', () => {
  const D = 86400000;
  const now = 100 * D;
  const base = { projectPath: '/p', projectName: 'P', model: 'm', subagents: 0, files: 0, errors: 0 };
  const sessions = [
    { ...base, sessionId: 'a', title: 'A', cost: 10, tools: 200, startedAt: now - 2 * D, lastActivityAt: now - 2 * D + 3600000 },
    { ...base, sessionId: 'b', title: 'B', cost: 2, tools: 60, errors: 6, startedAt: now - 5 * D, lastActivityAt: now - 5 * D + 3600000 },
    { ...base, sessionId: 'old', title: 'Old', cost: 500, tools: 9000, startedAt: now - 60 * D, lastActivityAt: now - 60 * D },
  ];
  const commits = { '/p': [1, 2, 3, 4].map((i) => ({ ts: now - 2 * D + i * 60000 })).concat([{ ts: now - 5 * D + 60000 }]) };
  const r = hallOfFame(sessions, commits, { days: 30, now });
  assert.equal(r.sessions, 2);
  assert.equal(r.commits, 5);
  const award = (k) => r.awards.find((a) => a.key === k);
  assert.deepEqual(award('shipped').entries.map((e) => [e.sessionId, e.label]), [['a', '4 commits'], ['b', '1 commit']]);
  assert.deepEqual(award('value').entries.map((e) => e.label), ['$2.50 per commit']);  // b has under 3 commits
  assert.deepEqual(award('clean').entries.map((e) => e.sessionId), ['a', 'b']);
  assert.equal(award('spender').entries[0].label, '$10.00');
  assert.equal(award('delegator'), undefined);
  assert.equal(hallOfFame(sessions, commits, { days: 0, now }).awards.find((a) => a.key === 'spender').entries[0].label, '$500');
});

test('plugin version and pinned install commands match package.json', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const { version } = require('../package.json');
  assert.equal(require('../plugin/.claude-plugin/plugin.json').version, version);
  for (const f of ['plugin/scripts/ensure-running.sh', 'plugin/skills/statusline/SKILL.md', 'plugin/README.md']) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    const pins = text.match(/claude-mission-control@[\w.]+/g) || [];
    assert.ok(pins.length, `${f} pins a version`);
    for (const p of pins) assert.equal(p, `claude-mission-control@${version}`, f);
  }
});

// --- session noise: automated runs and empty sessions ---
const { sessionKind } = require('../lib/transcripts');

const used = { 'claude-opus-5-5': { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } };

test('sessionKind marks claude -p runs as automated', () => {
  assert.equal(sessionKind({ entrypoint: 'sdk-cli', usage: used }), 'automated');
  assert.equal(sessionKind({ entrypoint: 'sdk-cli', usage: used }, true), 'automated');
});

test('sessionKind marks sessions that never called the model as empty, unless live', () => {
  assert.equal(sessionKind({ entrypoint: 'cli', usage: {} }), 'empty');
  assert.equal(sessionKind({ entrypoint: 'cli' }), 'empty');
  assert.equal(sessionKind({ entrypoint: 'cli', usage: {} }, true), null);
});

test('sessionKind leaves real sessions alone, whatever app started them', () => {
  assert.equal(sessionKind({ entrypoint: 'cli', usage: used }), null);
  assert.equal(sessionKind({ entrypoint: 'claude-desktop', usage: used }), null);
  assert.equal(sessionKind({ entrypoint: undefined, usage: used }), null);
  // subagent work alone still counts as activity
  assert.equal(sessionKind({ entrypoint: 'cli', usage: {}, subagentUsage: used }), null);
});

// --- prompt-derived titles: drop the "In <where>," preamble ---
const { tidyPromptTitle } = require('../lib/transcripts');

test('tidyPromptTitle drops a leading location clause', () => {
  assert.equal(tidyPromptTitle('In /Users/jo/Local Sites/strataWP: four untracked `ruvector.db` artifacts keep appearing'),
    'four untracked `ruvector.db` artifacts keep appearing');
  assert.equal(tidyPromptTitle('In the StrataWP monorepo, only `examples/basic-theme` has a typecheck script'),
    'only `examples/basic-theme` has a typecheck script');
  assert.equal(tidyPromptTitle('In the StrataWP monorepo at `/Users/jo/Local Sites/strataWP` (branch `feat/x`), the Wo block is wrong'),
    'the Wo block is wrong');
  assert.equal(tidyPromptTitle('In the StrataWP SEO plugin repo (/Users/jo/seo, main), `normalize_source` drops query strings'),
    '`normalize_source` drops query strings');
});

test('tidyPromptTitle keeps the file name when the clause points at a file', () => {
  assert.equal(tidyPromptTitle('In /Users/jo/themes/jonimms-theme/quick-deploy.sh, the rsync exclude list is wrong'),
    'quick-deploy.sh: the rsync exclude list is wrong');
  assert.equal(tidyPromptTitle('In wp-content/plugins/seo/includes/class-backlinks.php (jonimms.com repo, /Users/jo/a), links break'),
    'class-backlinks.php: links break');
});

test('tidyPromptTitle leaves ordinary prompts alone, apart from home paths', () => {
  assert.equal(tidyPromptTitle('make sure main is at its latest.'), 'make sure main is at its latest.');
  assert.equal(tidyPromptTitle('Independent of that, fix the build'), 'Independent of that, fix the build');
  assert.equal(tidyPromptTitle('In short, fix it'), 'In short, fix it'); // nothing location-like in the clause
  assert.equal(tidyPromptTitle('check /Users/jo/Projects/site for broken links'), 'check ~/Projects/site for broken links');
  assert.equal(tidyPromptTitle('In /Users/jo/x: ok'), 'In ~/x: ok'); // too little left after stripping
});

test('sessionTitle tidies prompt-derived titles but not AI or custom ones', () => {
  const { sessionTitle } = require('../lib/transcripts');
  const meta = { sessionId: 'abc12345-x', firstUserPrompt: 'In the StrataWP monorepo, the generator emits no apiVersion' };
  assert.deepEqual(sessionTitle(meta), { title: 'the generator emits no apiVersion', source: 'first-prompt' });
  assert.equal(sessionTitle({ ...meta, aiTitle: 'In the repo, do X' }).title, 'In the repo, do X');
  assert.equal(sessionTitle({ ...meta, firstUserPrompt: 'x'.repeat(300) }).title.length, 120);
});

// ---------- request guards (DNS rebinding / cross-origin POST) ----------
const guard = require('../lib/guard');

test('allowedHost: exact loopback names only on a loopback bind', () => {
  for (const h of ['127.0.0.1:4517', 'localhost:4517', 'LOCALHOST', '[::1]:4517', 'localhost']) {
    assert.equal(guard.allowedHost(h, '127.0.0.1'), true, h);
  }
  // The old prefix check let all of these through.
  for (const h of ['localhost.evil.example:4517', '127.0.0.1.evil.example', 'localhostx', 'evil.example', '', undefined, '[::1']) {
    assert.equal(guard.allowedHost(h, '127.0.0.1'), false, String(h));
  }
});

test('allowedHost: listed names and the bind address are accepted', () => {
  assert.equal(guard.allowedHost('mac.tail1234.ts.net', '127.0.0.1', ['mac.tail1234.ts.net']), true); // tailscale serve
  assert.equal(guard.allowedHost('100.70.1.2:4517', '100.70.1.2'), true);
  assert.equal(guard.allowedHost('evil.example', '100.70.1.2'), false); // opting into remote no longer disables the check
  assert.equal(guard.allowedHost('0.0.0.0', '0.0.0.0'), false); // wildcard bind adds nothing
  assert.deepEqual(guard.parseAllowedHosts(' a.ts.net, ,b '), ['a.ts.net', 'b']);
});

test('sameOrigin: Origin must name exactly the requested host', () => {
  assert.equal(guard.sameOrigin(undefined, 'localhost:4517'), true); // curl, no Origin
  assert.equal(guard.sameOrigin('http://localhost:4517', 'localhost:4517'), true);
  assert.equal(guard.sameOrigin('http://localhost:4517', 'LocalHost:4517'), true);
  assert.equal(guard.sameOrigin('http://localhost:9999', 'localhost:4517'), false); // another local app
  assert.equal(guard.sameOrigin('http://evil.example', '100.70.1.2:4517'), false);
  assert.equal(guard.sameOrigin('null', 'localhost:4517'), false); // sandboxed iframe
  assert.equal(guard.sameOrigin('file://', 'localhost:4517'), false);
});

// ---------- user-data storage ----------
test('chooseConfigDir: only a git checkout keeps data beside the code', () => {
  const { chooseConfigDir } = require('../lib/config');
  const base = { root: '/pkg', home: '/home/u' };
  assert.deepEqual(chooseConfigDir({ ...base, env: '/x', rootIsGit: true, rootWritable: true }), { dir: '/x', migrateFrom: null });
  assert.deepEqual(chooseConfigDir({ ...base, rootIsGit: true, rootWritable: true }), { dir: '/pkg', migrateFrom: null });
  const npmGlobal = chooseConfigDir({ ...base, rootIsGit: false, rootWritable: true }); // the case that lost data
  assert.equal(npmGlobal.dir, require('path').join('/home/u', '.config', 'claude-dashboard'));
  assert.equal(npmGlobal.migrateFrom, '/pkg');
});

test('writeJson is atomic and readJsonForWrite refuses to clobber a corrupt file', () => {
  const { writeJson, readJsonForWrite } = require('../lib/config');
  const dir = fsSync.mkdtempSync(pathMod.join(osMod.tmpdir(), 'cdash-'));
  const f = pathMod.join(dir, 'config.json');
  assert.deepEqual(readJsonForWrite(f, { fresh: true }), { fresh: true }); // missing = fresh start
  writeJson(f, { a: 1 });
  assert.deepEqual(readJsonForWrite(f, {}), { a: 1 });
  assert.deepEqual(fsSync.readdirSync(dir), ['config.json']); // no temp file left behind
  fsSync.writeFileSync(f, '{"sessionNotes": {"x": "trunc');
  assert.throws(() => readJsonForWrite(f, {}), /config\.json is not valid JSON/);
  fsSync.rmSync(dir, { recursive: true });
});

// ---------- scanner health ----------
test('scannerHealth flags format drift and unparseable lines, not normal scans', () => {
  const { scannerHealth } = require('../lib/transcripts');
  const now = Date.UTC(2026, 10, 14);
  const s = (o) => ({ lastActivityAt: now - 3600000, size: 200000, entrypoint: 'cli', usage: { m: {} }, badLines: 0, ...o });
  assert.deepEqual(scannerHealth([s(), s(), s()], now), []);
  const drift = scannerHealth([s({ usage: {} }), s({ usage: {} }), s({ usage: {} })], now);
  assert.equal(drift.length, 1);
  assert.match(drift[0], /format may have changed/);
  // Too few, too small, too old, or automated: not evidence of drift.
  assert.deepEqual(scannerHealth([s({ usage: {} }), s({ usage: {} })], now), []);
  assert.deepEqual(scannerHealth([s({ usage: {} }), s({ usage: {} }), s({ usage: {}, size: 100 })], now), []);
  assert.deepEqual(scannerHealth([1, 2, 3].map(() => s({ usage: {}, entrypoint: 'sdk-cli' })), now), []);
  assert.deepEqual(scannerHealth([1, 2, 3].map(() => s({ usage: {}, lastActivityAt: now - 30 * 86400000 })), now), []);
  assert.match(scannerHealth([s({ badLines: 5 })], now)[0], /5 transcript lines could not be parsed/);
});

test('scanLine counts marker lines that fail to parse', () => {
  const { scanLine } = require('../lib/transcripts');
  const scan = { usage: {}, days: {} };
  scanLine('{"type":"ai-title","aiTitle":"ok"}', scan);
  scanLine('{"type":"ai-title", broken', scan);
  scanLine('{"type":"assistant","message":{"usage": nope', scan);
  scanLine('not json and no marker', scan);
  assert.equal(scan.aiTitle, 'ok');
  assert.equal(scan.badLines, 2);
});

// --- Search filters: m: (model), b: (branch), file: (files changed) ---
const searchMod = require('../lib/search');

test('parseSearchQuery extracts m:, b: and file: filters, short and long forms', () => {
  const p = parseSearchQuery('m:Opus b:feat/forms file:functions.php fix nav');
  assert.equal(p.text, 'fix nav');
  assert.equal(p.model, 'opus');
  assert.equal(p.branch, 'feat/forms');
  assert.equal(p.file, 'functions.php');
  const l = parseSearchQuery('model:sonnet branch:main deploy');
  assert.equal(l.model, 'sonnet');
  assert.equal(l.branch, 'main');
  assert.equal(l.text, 'deploy');
});

test('parseSearchQuery leaves m:, b:, file: null when absent and ignores them mid-word', () => {
  const p = parseSearchQuery('team:alpha lib:x');
  assert.strictEqual(p.model, null);
  assert.strictEqual(p.branch, null);
  assert.strictEqual(p.file, null);
  assert.equal(p.text, 'team:alpha lib:x');
});

test('sessionMatchesFilters checks every model used, the branch and changed file paths', () => {
  const { sessionMatchesFilters } = searchMod;
  const meta = {
    model: 'claude-sonnet-5-5',
    usage: { 'claude-opus-5-5': {}, 'claude-sonnet-5-5': {} },
    gitBranch: 'feat/contact-form',
    changes: { '/r/site/wp-content/themes/x/functions.php': {}, '/r/site/style.scss': {} },
  };
  assert.equal(sessionMatchesFilters(meta, { model: null, branch: null, file: null }), true);
  assert.equal(sessionMatchesFilters(meta, { model: 'opus' }), true);
  assert.equal(sessionMatchesFilters(meta, { model: 'haiku' }), false);
  assert.equal(sessionMatchesFilters(meta, { branch: 'contact' }), true);
  assert.equal(sessionMatchesFilters(meta, { branch: 'main' }), false);
  assert.equal(sessionMatchesFilters(meta, { file: 'functions.php' }), true);
  assert.equal(sessionMatchesFilters(meta, { file: 'header.php' }), false);
  assert.equal(sessionMatchesFilters(meta, { model: 'opus', file: 'header.php' }), false);
});

test('sessionMatchesFilters fails a filter the session has no data for', () => {
  const { sessionMatchesFilters } = searchMod;
  assert.equal(sessionMatchesFilters({}, { model: 'opus' }), false);
  assert.equal(sessionMatchesFilters({ gitBranch: null }, { branch: 'main' }), false);
  assert.equal(sessionMatchesFilters({ changes: null }, { file: 'a.php' }), false);
});

const filterGroups = () => new Map([
  ['/r/site', {
    path: '/r/site',
    sessions: [
      { sessionId: 's1', lastActivityAt: 3000, gitBranch: 'main', model: 'claude-opus-5-5', changes: { '/r/site/functions.php': {} } },
      { sessionId: 's2', lastActivityAt: 2000, gitBranch: 'feat/forms', model: 'claude-sonnet-5-5', changes: null },
    ],
  }],
]);

test('searchTitles applies b:, m: and file:, and a filter-only query lists matching sessions', () => {
  const title = (m) => ({ title: `Fix nav ${m.sessionId}` });
  const ids = (q) => searchMod.searchTitles(q, filterGroups(), title).map((r) => r.sessionId);
  assert.deepEqual(ids('fix'), ['s1', 's2']);
  assert.deepEqual(ids('fix b:forms'), ['s2']);
  assert.deepEqual(ids('fix m:opus'), ['s1']);
  assert.deepEqual(ids('file:functions.php'), ['s1']);
});

test('searchNotes applies the session filters', () => {
  const notes = { s1: 'stripe webhook', s2: 'stripe keys' };
  assert.deepEqual(searchMod.searchNotes('stripe m:sonnet', filterGroups(), notes).map((r) => r.sessionId), ['s2']);
});

test('sessionFilterFor is null without session filters, else a sessionId predicate', () => {
  const { sessionFilterFor } = searchMod;
  assert.equal(sessionFilterFor('deploy project:site', filterGroups()), null);
  const f = sessionFilterFor('deploy b:main', filterGroups());
  assert.equal(f('s1'), true);
  assert.equal(f('s2'), false);
  assert.equal(f('unknown'), false);
  assert.equal(f(null), false);
});

test('searchHistory keeps only prompts from allowed sessions when given a filter', async () => {
  const fsx = require('fs');
  const osx = require('os');
  const dir = fsx.mkdtempSync(require('path').join(osx.tmpdir(), 'cd-hist-'));
  const file = require('path').join(dir, 'history.jsonl');
  fsx.writeFileSync(file, [
    JSON.stringify({ display: 'deploy the site', project: '/r/site', timestamp: 1, sessionId: 's1' }),
    JSON.stringify({ display: 'deploy again', project: '/r/site', timestamp: 2, sessionId: 's2' }),
    JSON.stringify({ display: 'deploy, no session', project: '/r/site', timestamp: 3 }),
  ].join('\n') + '\n');
  const all = await searchMod.searchHistory('deploy', { file });
  assert.equal(all.length, 3);
  const only = await searchMod.searchHistory('deploy', { file, allowSession: (id) => id === 's1' });
  assert.deepEqual(only.map((r) => r.sessionId), ['s1']);
  // Windows may still hold the read stream's handle a moment after the search
  // resolves; rmSync's retries cover EBUSY/ENOTEMPTY there.
  fsx.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test('searchHistory finds prompts by a query with a double quote or backslash', async () => {
  const fsx = require('fs');
  const osx = require('os');
  const dir = fsx.mkdtempSync(require('path').join(osx.tmpdir(), 'cd-hist-'));
  const file = require('path').join(dir, 'history.jsonl');
  fsx.writeFileSync(file, [
    JSON.stringify({ display: 'fix "Save" button', project: '/r/site', timestamp: 1, sessionId: 's1' }),
    JSON.stringify({ display: 'open C:\\Users\\jon\\notes', project: '/r/site', timestamp: 2, sessionId: 's2' }),
  ].join('\n') + '\n');
  assert.deepEqual((await searchMod.searchHistory('"save"', { file })).map((r) => r.sessionId), ['s1']);
  const bs = await searchMod.searchHistory('c:\\users\\jon', { file });
  assert.deepEqual(bs.map((r) => r.sessionId), ['s2']);
  assert.ok(bs[0].snippet.includes('C:\\Users\\jon'));
  fsx.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test('searchTranscripts skips sessions the filters exclude', async () => {
  const fsx = require('fs');
  const osx = require('os');
  const p = require('path');
  const dir = fsx.mkdtempSync(p.join(osx.tmpdir(), 'cd-tx-'));
  const line = JSON.stringify({ type: 'user', message: { content: 'the flaky test again' }, timestamp: '2026-11-01T00:00:00Z' });
  const groups = filterGroups();
  for (const m of groups.get('/r/site').sessions) {
    m.file = p.join(dir, `${m.sessionId}.jsonl`);
    fsx.writeFileSync(m.file, line + '\n');
  }
  const r = await searchMod.searchTranscripts('flaky b:forms', groups);
  assert.deepEqual(r.matches.map((x) => x.sessionId), ['s2']);
  assert.equal(r.total, 1);
  // Windows may still hold the read stream's handle a moment after the search
  // resolves; rmSync's retries cover EBUSY/ENOTEMPTY there.
  fsx.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

// --- Head cut off by a pasted image (issue #4) ---
const { scanFile, groupByProject } = require('../lib/transcripts');

test('scanFile recovers cwd when a pasted image pushes it past the head read', async () => {
  const fsx = require('fs');
  const osx = require('os');
  const p = require('path');
  const dir = fsx.mkdtempSync(p.join(osx.tmpdir(), 'cd-head-'));
  const id = '11111111-2222-3333-4444-555555555555';
  const file = p.join(dir, `${id}.jsonl`);
  const ts = '2026-11-20T10:00:00.000Z';
  const lines = [
    { type: 'queue-operation', operation: 'enqueue', timestamp: ts, sessionId: id },
    {
      type: 'user',
      message: { role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(120 * 1024) } },
        { type: 'text', text: 'why is this button misaligned?' },
      ] },
      timestamp: ts, cwd: '/home/alex/site', sessionId: id, gitBranch: 'main',
    },
    { type: 'assistant', message: { id: 'm1', model: 'claude-opus-5', usage: { input_tokens: 10, output_tokens: 5 } }, timestamp: ts, cwd: '/home/alex/site', gitBranch: 'main' },
  ];
  fsx.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const meta = await scanFile(file, id);
  assert.equal(meta.cwd, '/home/alex/site');
  assert.equal(meta.gitBranch, 'main');
  assert.equal(meta.firstUserPrompt, 'why is this button misaligned?');
  assert.equal(meta.usage['claude-opus-5'].input, 10);
  assert.equal(groupByProject([meta]).size, 1);
  fsx.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

test('scanLine only captures the origin record when asked to', () => {
  const line = JSON.stringify({ type: 'user', message: { content: 'hi' }, cwd: '/r/a', gitBranch: 'dev', timestamp: AUG10 });
  const idle = freshScan();
  scanLine(line, idle);
  assert.equal(idle.origin, undefined);
  const scan = { ...freshScan(), needOrigin: true };
  scanLine(line, scan);
  assert.deepEqual(scan.origin, { cwd: '/r/a', gitBranch: 'dev', startedAt: Date.parse(AUG10), firstUserPrompt: 'hi' });
  assert.equal(scan.needOrigin, false);
  scanLine(JSON.stringify({ type: 'user', message: { content: 'later' }, cwd: '/r/b' }), scan);
  assert.equal(scan.origin.cwd, '/r/a');
});

// --- MCP server (lib/mcp.js): JSON-RPC over stdio, read-only tools ---
const { createMcpHandler, MCP_TOOLS } = require('../lib/mcp');

// Fake dashboard: maps request paths to canned JSON, records what was asked.
function fakeDash(routes) {
  const asked = [];
  const get = async (p) => {
    asked.push(p);
    const key = Object.keys(routes).find((k) => p === k || p.startsWith(k + '?'));
    if (!key) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    return routes[key];
  };
  return { get, asked };
}
const call = (h, name, args = {}, id = 7) => h({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const payload = (res) => JSON.parse(res.result.content[0].text);

test('mcp initialize names the server and offers tools, echoing a supported protocol version', async () => {
  const h = createMcpHandler(fakeDash({}));
  const res = await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code' } } });
  assert.equal(res.id, 1);
  assert.equal(res.result.protocolVersion, '2025-06-18');
  assert.equal(res.result.serverInfo.name, 'mission-control');
  assert.ok(res.result.capabilities.tools);
});

test('mcp initialize answers an unknown protocol version with its own latest', async () => {
  const h = createMcpHandler(fakeDash({}));
  const res = await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.notEqual(res.result.protocolVersion, '1999-01-01');
});

test('mcp notifications get no reply, ping gets an empty result, unknown methods -32601', async () => {
  const h = createMcpHandler(fakeDash({}));
  assert.equal(await h({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.deepEqual((await h({ jsonrpc: '2.0', id: 2, method: 'ping' })).result, {});
  assert.equal((await h({ jsonrpc: '2.0', id: 3, method: 'resources/write' })).error.code, -32601);
});

test('mcp tools/list offers exactly the four read-only tools, each with an input schema', async () => {
  const h = createMcpHandler(fakeDash({}));
  const res = await h({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
  assert.deepEqual(res.result.tools.map((t) => t.name).sort(), ['live_sessions', 'read_session', 'search_sessions', 'usage_summary']);
  for (const t of res.result.tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.annotations.readOnlyHint, true);
  }
  assert.equal(MCP_TOOLS.length, 4);
});

test('mcp unknown tool is a -32602 error', async () => {
  const h = createMcpHandler(fakeDash({}));
  assert.equal((await call(h, 'open_terminal')).error.code, -32602);
});

test('mcp live_sessions lists waiting sessions first, without resume commands or pids', async () => {
  const state = {
    liveSessions: [
      { sessionId: 'a', pid: 1, projectName: 'site', title: 'Fix nav', status: 'busy', model: 'claude-opus-5-5', estCost: 1.6, burnRate: 3.2, context: { pct: 14 }, lastAction: { verb: 'running', target: 'npm test' }, startedAt: Date.parse('2026-11-15T10:00:00Z'), resumeCommand: "cd '/x' && claude --resume a" },
      { sessionId: 'b', pid: 2, projectName: 'shop', title: 'Stripe', status: 'waiting', waitingFor: 'permission', waitingReason: 'Bash: rm -rf build', model: 'claude-sonnet-5-5', estCost: 0.4, context: { pct: 80 }, startedAt: Date.parse('2026-11-15T09:00:00Z') },
    ],
  };
  const h = createMcpHandler(fakeDash({ '/api/state': state }));
  const out = payload(await call(h, 'live_sessions'));
  assert.deepEqual(out.sessions.map((s) => s.sessionId), ['b', 'a']);
  assert.equal(out.sessions[0].needsYou, true);
  assert.equal(out.sessions[0].waitingReason, 'Bash: rm -rf build');
  assert.equal(out.sessions[1].contextPct, 14);
  assert.equal(out.sessions[1].lastAction, 'running npm test');
  assert.equal(out.sessions[1].startedAt, '2026-11-15T10:00:00.000Z');
  const raw = JSON.stringify(out);
  assert.ok(!raw.includes('resume') && !raw.includes('"pid"'));
});

test('mcp search_sessions passes the query encoded, deep by default, and shapes the matches', async () => {
  const dash = fakeDash({ '/api/search': {
    prompts: [{ snippet: 'deploy the site', projectName: 'site', timestamp: Date.parse('2026-11-01T00:00:00Z'), sessionId: 's1' }],
    titles: [{ title: 'Deploy', projectName: 'site', sessionId: 's1', lastActivityAt: Date.parse('2026-11-02T00:00:00Z') }],
    notes: [],
    transcripts: { matches: [{ role: 'claude', text: 'deployed', ts: null, sessionId: 's1', projectName: 'site' }], scanned: 3, total: 3, complete: true },
    chats: [{ title: 'should not appear' }],
  } });
  const h = createMcpHandler(dash);
  const out = payload(await call(h, 'search_sessions', { query: 'deploy b:main' }));
  assert.equal(dash.asked[0], '/api/search?q=deploy%20b%3Amain&deep=1');
  assert.deepEqual(out.prompts[0], { project: 'site', sessionId: 's1', at: '2026-11-01T00:00:00.000Z', text: 'deploy the site' });
  assert.equal(out.titles[0].title, 'Deploy');
  assert.equal(out.transcripts.matches[0].text, 'deployed');
  assert.equal(out.transcripts.complete, true);
  assert.equal(out.chats, undefined);
});

test('mcp search_sessions rejects a missing or too-short query without calling the dashboard', async () => {
  const dash = fakeDash({});
  const h = createMcpHandler(dash);
  const res = await call(h, 'search_sessions', { query: 'x' });
  assert.equal(res.result.isError, true);
  assert.equal(dash.asked.length, 0);
});

test('mcp read_session returns the last N turns and rejects ids that are not session ids', async () => {
  const events = Array.from({ length: 50 }, (_, i) => ({ kind: i % 2 ? 'assistant' : 'user', text: `turn ${i}`, ts: null }));
  events.push({ kind: 'tool', name: 'Bash', input: 'npm test', ts: null });
  const dash = fakeDash({ '/api/session': { sessionId: '58ec9cab-e791-4580-8d21-71d4252b2f91', title: 'Atuin', projectName: '.gaffer', note: null, changeCount: 2, events, truncatedTurns: 0 } });
  const h = createMcpHandler(dash);
  const out = payload(await call(h, 'read_session', { sessionId: '58ec9cab-e791-4580-8d21-71d4252b2f91', last: 3 }));
  assert.equal(dash.asked[0], '/api/session?id=58ec9cab-e791-4580-8d21-71d4252b2f91');
  assert.equal(out.events.length, 3);
  assert.deepEqual(out.events[2], { kind: 'tool', at: null, tool: 'Bash', input: 'npm test' });
  assert.equal(out.earlierTurnsOmitted, 48);
  const bad = await call(h, 'read_session', { sessionId: '../../etc/passwd' });
  assert.equal(bad.result.isError, true);
  assert.equal(dash.asked.length, 1);
});

test('mcp usage_summary combines limits, forecast and the week', async () => {
  const state = {
    quota: { utilization: 15, weeklyUtilization: 2, resetsAt: '2026-11-15T19:39:59Z', weeklyResetsAt: '2026-11-20T20:59:59Z', source: 'api' },
    forecast: { session: { hitAt: Date.parse('2026-11-15T18:05:00Z') }, week: { hitAt: null } },
  };
  const stats = { week: { sessions: 20, prompts: 93, cost: 194.38, projects: [{ name: 'site', cost: 128.24 }] }, totals: { sessions: 61, prompts: 3075, cost: 869.93 }, topSessions: [] };
  const h = createMcpHandler(fakeDash({ '/api/state': state, '/api/stats': stats }));
  const out = payload(await call(h, 'usage_summary'));
  assert.equal(out.limits.fiveHourPct, 15);
  assert.equal(out.limits.fiveHourRunsOutAt, '2026-11-15T18:05:00.000Z');
  assert.equal(out.limits.weekRunsOutAt, null);
  assert.equal(out.week.cost, 194.38);
  assert.equal(out.allTime.sessions, 61);
});

test('mcp tool call says how to start the dashboard when it is not running', async () => {
  const h = createMcpHandler(fakeDash({}));
  const res = await call(h, 'live_sessions');
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /isn't running/);
});

test('mcp stdio answers every request before exiting when stdin closes', () => {
  const { spawnSync } = require('child_process');
  const p = require('path');
  const r = spawnSync(process.execPath, [p.join(__dirname, '..', 'bin', 'claude-dashboard.js'), 'mcp'], {
    input: '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"live_sessions","arguments":{}}}\n',
    env: { ...process.env, CLAUDE_DASH_PORT: '1' }, // nothing listens on port 1
    encoding: 'utf8',
    timeout: 10000,
  });
  const reply = JSON.parse(r.stdout.trim());
  assert.equal(reply.id, 9);
  assert.equal(reply.result.isError, true);
});

test('mcp search_sessions says which filters it applied, so a filter-only match is explained', async () => {
  const h = createMcpHandler(fakeDash({ '/api/search': { prompts: [], titles: [], notes: [], transcripts: null } }));
  const out = payload(await call(h, 'search_sessions', { query: 'file:functions.php b:main', deep: false }));
  assert.deepEqual(out.filters, { file: 'functions.php', branch: 'main' });
  assert.equal(out.matchedText, null);
});

const { parseDigestTime, endOfDayDue, endOfDaySummary, localDay } = require('../lib/notify');

test('parseDigestTime: accepts 24-hour HH:MM, rejects the rest', () => {
  assert.equal(parseDigestTime('18:00'), 1080);
  assert.equal(parseDigestTime('7:05'), 425);
  assert.equal(parseDigestTime(' 23:59 '), 1439);
  for (const bad of ['', null, undefined, '24:00', '18:60', '6pm', '18', 1800]) {
    assert.equal(parseDigestTime(bad), null, String(bad));
  }
});

test('endOfDayDue: off without a valid time', () => {
  const now = new Date(2026, 10, 22, 19, 0).getTime();
  assert.equal(endOfDayDue(now, '', null, 0), false);
  assert.equal(endOfDayDue(now, 'nope', null, 0), false);
});

test('endOfDayDue: fires at or after the time, once per day', () => {
  const started = new Date(2026, 10, 22, 9, 0).getTime();
  const before = new Date(2026, 10, 22, 17, 59).getTime();
  const at = new Date(2026, 10, 22, 18, 0).getTime();
  const later = new Date(2026, 10, 22, 21, 0).getTime();
  assert.equal(endOfDayDue(before, '18:00', null, started), false);
  assert.equal(endOfDayDue(at, '18:00', null, started), true);
  assert.equal(endOfDayDue(later, '18:00', localDay(at), started), false);
  const tomorrow = new Date(2026, 10, 23, 18, 1).getTime();
  assert.equal(endOfDayDue(tomorrow, '18:00', localDay(at), started), true);
});

test('endOfDayDue: a restart after the time waits for tomorrow', () => {
  const restarted = new Date(2026, 10, 22, 18, 30).getTime();
  const now = new Date(2026, 10, 22, 18, 31).getTime();
  assert.equal(endOfDayDue(now, '18:00', null, restarted), false);
  const tomorrow = new Date(2026, 10, 23, 18, 0).getTime();
  assert.equal(endOfDayDue(tomorrow, '18:00', null, restarted), true);
});

test('endOfDaySummary: null on a quiet day', () => {
  assert.equal(endOfDaySummary({ sessions: 0, cost: 0, waiting: [], unpushed: [] }), null);
});

test('endOfDaySummary: sessions, cost, waiting and unpushed', () => {
  const m = endOfDaySummary({
    sessions: 4,
    cost: 12.3,
    waiting: ['api-server'],
    unpushed: [{ name: 'strataWP', ahead: 2, changes: 0 }, { name: 'blog', ahead: 0, changes: 3 }],
  });
  assert.equal(m.title, 'Claude: end of day');
  assert.equal(m.body, '4 sessions today, about $12.30. Still needs you: api-server. Unpushed work: strataWP (2 unpushed), blog (3 uncommitted).');
});

test('endOfDaySummary: singular session, no cost, long lists truncated', () => {
  const m = endOfDaySummary({ sessions: 1, cost: 0, waiting: ['a', 'b', 'c', 'd', 'e'] });
  assert.equal(m.body, '1 session today. Still needs you: a, b, c and 2 more.');
  assert.ok(!m.body.includes(String.fromCharCode(0x2014)));
});

// ---------- Claude Duet feed ----------
const { validFeedConfig, applyDuetPatch, parseDuetFeed, ghArgs, splitHttp, interpretFetch, duetStatus, duetView, askKey, newDuetAsks, duetAskLine, duetToast, SCHEMA: DUET_SCHEMA } = require('../lib/duet');

const DUET_FEED = {
  schema: 'mission-control.duet-feed',
  version: 1,
  generatedAt: '2026-10-28T15:00:00Z',
  expectedNextAt: '2026-10-28T18:00:00Z',
  source: { app: 'Claude Duet', writer: 'routine' },
  counts: { needsYou: 1, working: 1, stopped: 0, open: 2 },
  tasks: [
    { id: 't_81bd07', title: 'Site indexing diagnosis', state: 'working', needs: null, channel: 'Main', priority: 'high', due: null, updatedAt: '2026-10-28T14:40:00Z' },
    { id: 't_3f9a2c', title: 'Profile draft', state: 'ready_for_you', needs: { kind: 'review', question: 'Ready to publish the profile as drafted?' }, channel: 'Main', priority: 'medium', due: '2026-11-05', updatedAt: '2026-10-28T14:52:00Z' },
  ],
  results: [{ taskId: 't_5c11e4', title: 'Meetup brief', summary: 'Brief is drafted and waiting on your read.', at: '2026-10-28T13:10:00Z' }],
};

test('validFeedConfig: owner/repo alone gets the default path and branch', () => {
  assert.deepEqual(validFeedConfig({ repo: 'someone/duet-feed' }), { repo: 'someone/duet-feed', path: 'feed.json', ref: 'main' });
  assert.deepEqual(validFeedConfig({ repo: 'a-b/c.d_e', path: 'out/feed.json', ref: 'release/1' }), { repo: 'a-b/c.d_e', path: 'out/feed.json', ref: 'release/1' });
  assert.equal(validFeedConfig(null), null);
  assert.equal(validFeedConfig('someone/duet-feed'), null);
});

test('validFeedConfig: rejects shell, traversal and non-json paths', () => {
  for (const bad of [
    { repo: 'a/b; rm -rf ~' },
    { repo: 'a/b c' },
    { repo: 'nobody' },
    { repo: 'a/b', path: '../secrets.json' },
    { repo: 'a/b', path: '/etc/feed.json' },
    { repo: 'a/b', path: 'feed.js' },
    { repo: 'a/b', ref: 'main..x' },
    { repo: 'a/b', ref: '--upload-pack=x' },
    { repo: 'a/b', ref: 'main?x=1' },
  ]) assert.equal(validFeedConfig(bad), null, JSON.stringify(bad));
});

test('parseDuetFeed: the spec example parses and unknown fields are dropped', () => {
  const r = parseDuetFeed(JSON.stringify({ ...DUET_FEED, extra: { anything: true } }));
  assert.equal(r.ok, true);
  assert.equal(r.feed.generatedAt, Date.parse('2026-10-28T15:00:00Z'));
  assert.equal(r.feed.expectedNextAt, Date.parse('2026-10-28T18:00:00Z'));
  assert.equal(r.feed.tasks.length, 2);
  assert.deepEqual(r.feed.tasks[1], {
    id: 't_3f9a2c', title: 'Profile draft', state: 'ready_for_you',
    needs: { kind: 'review', question: 'Ready to publish the profile as drafted?' },
    channel: 'Main', priority: 'medium', due: '2026-11-05', updatedAt: Date.parse('2026-10-28T14:52:00Z'),
  });
  assert.deepEqual(r.feed.results, [{ taskId: 't_5c11e4', title: 'Meetup brief', summary: 'Brief is drafted and waiting on your read.', at: Date.parse('2026-10-28T13:10:00Z') }]);
  assert.equal('extra' in r.feed, false);
  assert.equal('counts' in r.feed, false);
});

test('parseDuetFeed: version gate and envelope checks', () => {
  const v2 = parseDuetFeed(JSON.stringify({ ...DUET_FEED, version: 2 }));
  assert.deepEqual(v2, { ok: false, error: 'feed version 2 needs a newer dashboard' });
  assert.equal(parseDuetFeed(JSON.stringify({ ...DUET_FEED, version: '1' })).ok, false);
  assert.equal(parseDuetFeed(JSON.stringify({ ...DUET_FEED, schema: 'something-else' })).error, 'not a Mission Control Duet feed');
  assert.equal(parseDuetFeed(JSON.stringify({ ...DUET_FEED, generatedAt: 'yesterday' })).error, 'feed has no generatedAt');
  assert.equal(parseDuetFeed('{not json').error, 'feed is not valid JSON');
  assert.equal(parseDuetFeed('').ok, false);
  assert.equal(parseDuetFeed(undefined).ok, false);
  assert.equal(parseDuetFeed('null').ok, false);
  assert.equal(DUET_SCHEMA, 'mission-control.duet-feed');
});

test('parseDuetFeed: drops bad tasks, clamps strings, caps counts and size', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `t_${i}`, title: `Task ${i}`, state: 'working' }));
  const r = parseDuetFeed(JSON.stringify({
    ...DUET_FEED,
    tasks: [
      { id: 'x1', title: 'Resolved one', state: 'resolved' },
      { id: '   ', title: 'No id', state: 'working' },
      { id: 'x2', title: '', state: 'working' },
      { id: 'x3', title: 'T'.repeat(300), state: 'stopped', needs: { kind: 'approve', question: 'q' }, priority: 'urgent', due: '28 Oct', channel: 'C'.repeat(90) },
      { id: 'x4', title: '  spaced\n\ttitle  ', state: 'up_next', needs: { kind: 'input', question: 'Q'.repeat(400) } },
      ...many,
    ],
    results: Array.from({ length: 15 }, (_, i) => ({ title: `Done ${i}`, summary: 'S'.repeat(500) })),
  }));
  assert.equal(r.ok, true);
  assert.equal(r.feed.tasks.length, 50);
  const [x3, x4] = r.feed.tasks;
  assert.equal(x3.id, 'x3');
  assert.equal(x3.title.length, 120);
  assert.equal(x3.needs, null);
  assert.equal(x3.priority, null);
  assert.equal(x3.due, null);
  assert.equal(x3.channel.length, 40);
  assert.equal(x4.title, 'spaced title');
  assert.equal(x4.needs.question.length, 200);
  assert.equal(r.feed.results.length, 10);
  assert.equal(r.feed.results[0].summary.length, 200);
  assert.equal(r.feed.results[0].taskId, null);
  const huge = JSON.stringify({ ...DUET_FEED, pad: 'x'.repeat(260 * 1024) });
  assert.deepEqual(parseDuetFeed(huge), { ok: false, error: 'feed is empty or over 256 KB' });
});

test('splitHttp: 200 with body, 304 with none, CRLF and LF', () => {
  const ok = splitHttp('HTTP/2.0 200 OK\r\nEtag: "abc"\r\nContent-Type: application/vnd.github.raw+json\r\n\r\n{"a":1}\n');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.etag, '"abc"');
  assert.equal(ok.body, '{"a":1}\n');
  const nm = splitHttp('HTTP/2.0 304 Not Modified\r\nEtag: W/"abc"\r\n\r\n');
  assert.equal(nm.status, 304);
  assert.equal(nm.headers.etag, 'W/"abc"');
  assert.equal(nm.body, '');
  const lf = splitHttp('HTTP/1.1 403 Forbidden\nContent-Length: 2\n\n{}');
  assert.equal(lf.status, 403);
  assert.equal(lf.body, '{}');
  assert.equal(splitHttp('').status, null);
  assert.equal(splitHttp(undefined).status, null);
});

test('ghArgs: endpoint from config only, If-None-Match only for a well-formed ETag', () => {
  const cfg = { repo: 'someone/duet-feed', path: 'feed.json', ref: 'main' };
  assert.deepEqual(ghArgs(cfg, null), ['api', 'repos/someone/duet-feed/contents/feed.json?ref=main', '--include', '-H', 'Accept: application/vnd.github.raw+json']);
  assert.deepEqual(ghArgs(cfg, '"abc"').slice(-2), ['-H', 'If-None-Match: "abc"']);
  assert.deepEqual(ghArgs(cfg, 'W/"abc"').slice(-2), ['-H', 'If-None-Match: W/"abc"']);
  for (const bad of ['abc', '"a"\r\nX-Evil: 1', '', 42]) assert.equal(ghArgs(cfg, bad).length, 5, String(bad));
  assert.equal(ghArgs({ ...cfg, ref: 'release/1' }, null)[1], 'repos/someone/duet-feed/contents/feed.json?ref=release%2F1');
});

test('interpretFetch: ok, not-modified, auth and missing-feed errors', () => {
  const body = JSON.stringify(DUET_FEED);
  const ok = interpretFetch(null, `HTTP/2.0 200 OK\r\nEtag: "v1"\r\n\r\n${body}`, '');
  assert.equal(ok.kind, 'ok');
  assert.equal(ok.etag, '"v1"');
  assert.equal(ok.feed.tasks.length, 2);
  // gh exits non-zero on a 304 but still prints the status line.
  assert.deepEqual(interpretFetch(new Error('exit 1'), 'HTTP/2.0 304 Not Modified\r\n\r\n', 'gh: HTTP 304'), { kind: 'not-modified' });
  assert.equal(interpretFetch(new Error('exit 1'), 'HTTP/2.0 404 Not Found\r\n\r\n{}', '').error, 'feed not found (repo, path or branch, or gh lacks access)');
  assert.equal(interpretFetch(new Error('exit 1'), 'HTTP/2.0 401 Unauthorized\r\n\r\n{}', '').error, 'gh is not signed in. Run gh auth login.');
  assert.equal(interpretFetch(new Error('spawn gh ETIMEDOUT'), '', '').error, 'spawn gh ETIMEDOUT');
  assert.equal(interpretFetch(null, 'HTTP/2.0 200 OK\r\n\r\n{"schema":"nope"}', '').error, 'not a Mission Control Duet feed');
  assert.equal(interpretFetch(null, `HTTP/2.0 200 OK\r\nEtag: bogus\r\n\r\n${body}`, '').etag, null);
});

test('duetView: needs-you first, then stopped, working, up next; stale after the expected run plus grace', () => {
  const feed = parseDuetFeed(JSON.stringify({
    ...DUET_FEED,
    tasks: [
      ...DUET_FEED.tasks,
      { id: 't_up', title: 'Later', state: 'up_next', updatedAt: '2026-10-28T14:59:00Z' },
      { id: 't_st', title: 'Blocked', state: 'stopped', updatedAt: '2026-10-28T10:00:00Z' },
      { id: 't_r2', title: 'Older ask', state: 'ready_for_you', updatedAt: '2026-10-28T09:00:00Z' },
    ],
  })).feed;
  const v = duetView({ feed, error: null }, Date.parse('2026-10-28T16:00:00Z'));
  assert.deepEqual(v.tasks.map((t) => t.id), ['t_3f9a2c', 't_r2', 't_st', 't_81bd07', 't_up']);
  assert.equal(v.needsYou, 2);
  assert.equal(v.stale, false);
  assert.equal(duetView({ feed }, Date.parse('2026-10-28T18:30:00Z')).stale, false);
  assert.equal(duetView({ feed }, Date.parse('2026-10-28T18:31:00Z')).stale, true);
  const noNext = { ...feed, expectedNextAt: null };
  assert.equal(duetView({ feed: noNext }, Date.parse('2026-10-28T21:29:00Z')).stale, false);
  assert.equal(duetView({ feed: noNext }, Date.parse('2026-10-28T21:31:00Z')).stale, true);
  assert.equal(duetView({ feed, error: 'gh is not signed in. Run gh auth login.' }, 0).error, 'gh is not signed in. Run gh auth login.');
  assert.equal(duetView(null, 0), null);
  assert.equal(duetView({ feed: null, error: 'x' }, 0), null);
});

test('newDuetAsks: never on first fetch, once per ask, again when the kind changes', () => {
  const tasks = parseDuetFeed(JSON.stringify(DUET_FEED)).feed.tasks;
  assert.deepEqual(newDuetAsks(null, tasks), []);
  assert.deepEqual(newDuetAsks(new Set(), tasks).map((t) => t.id), ['t_3f9a2c']);
  const seen = new Set(tasks.filter((t) => t.state === 'ready_for_you').map(askKey));
  assert.deepEqual(newDuetAsks(seen, tasks), []);
  const reworded = tasks.map((t) => (t.needs ? { ...t, needs: { ...t.needs, question: 'Publish it?' } } : t));
  assert.deepEqual(newDuetAsks(seen, reworded), []);
  const nowInput = tasks.map((t) => (t.needs ? { ...t, needs: { kind: 'input', question: 'Which photo?' } } : t));
  assert.deepEqual(newDuetAsks(seen, nowInput).map((t) => t.id), ['t_3f9a2c']);
  assert.equal(askKey({ id: 't_1', needs: null }), 't_1:');
});

test('applyDuetPatch: sets a validated feed, null turns it off, bad input keeps the old one', () => {
  const on = applyDuetPatch({ duetFeed: null, duetNotify: true }, { duetFeed: { repo: 'someone/duet-feed' } });
  assert.deepEqual(on.duetFeed, { repo: 'someone/duet-feed', path: 'feed.json', ref: 'main' });
  assert.deepEqual(applyDuetPatch({ ...on }, { duetFeed: { repo: 'a/b; rm -rf ~' } }).duetFeed, on.duetFeed);
  assert.deepEqual(applyDuetPatch({ ...on }, { duetFeed: 'someone/other' }).duetFeed, on.duetFeed);
  assert.equal(applyDuetPatch({ ...on }, { duetFeed: null }).duetFeed, null);
  assert.equal(applyDuetPatch({ ...on }, { duetNotify: false }).duetNotify, false);
  assert.equal(applyDuetPatch({ ...on }, { duetNotify: 'no' }).duetNotify, true);
  assert.deepEqual(applyDuetPatch({ ...on }, { theme: 'bento' }), on);
  assert.deepEqual(applyDuetPatch({ ...on }, null), on);
});

test('duetStatus: configured, last answer, error and whether gh was found', () => {
  assert.deepEqual(duetStatus(null, null, null), { configured: false, repo: null, lastOkAt: null, error: null, gh: false });
  assert.deepEqual(
    duetStatus({ repo: 'someone/duet-feed' }, { feed: {}, lastOkAt: 5, error: 'gh is not signed in. Run gh auth login.' }, '/opt/homebrew/bin/gh'),
    { configured: true, repo: 'someone/duet-feed', lastOkAt: 5, error: 'gh is not signed in. Run gh auth login.', gh: true },
  );
  assert.equal(duetStatus({ repo: 'not a repo' }, null, '/usr/local/bin/gh').configured, false);
});

// A fetch for the old feed config must not answer a save that changed it.
function duetCollector(feeds) {
  const { Collector } = require('../lib/collector');
  const c = new Collector();
  const state = { cfg: { repo: 'someone/feed-a' }, calls: [], pending: [] };
  c.duetConfig = () => state.cfg;
  c.duetFetch = (cfg) => {
    state.calls.push(cfg.repo);
    return new Promise((resolve) => state.pending.push(() => resolve({ kind: 'ok', etag: '"e"', feed: feeds[cfg.repo] })));
  };
  const settle = async () => { while (state.pending.length) { state.pending.shift()(); await new Promise((r) => setImmediate(r)); } };
  return { c, state, settle };
}

test('Collector.refreshDuet: a feed changed mid-fetch is fetched again, the stale answer dropped', async () => {
  const feeds = { 'someone/feed-a': { tag: 'A' }, 'someone/feed-b': { tag: 'B' } };
  const { c, state, settle } = duetCollector(feeds);
  const first = c.refreshDuet();
  state.cfg = { repo: 'someone/feed-b' };
  const save = c.refreshDuet();
  assert.equal(save, first); // still one fetch at a time
  await settle();
  await save;
  assert.deepEqual(state.calls, ['someone/feed-a', 'someone/feed-b']);
  assert.equal(c.raw.duet.feed.tag, 'B');
});

test('Collector.refreshDuet: clearing the feed mid-fetch leaves nothing behind', async () => {
  const { c, state, settle } = duetCollector({ 'someone/feed-a': { tag: 'A' } });
  const first = c.refreshDuet();
  state.cfg = null;
  await settle();
  await first;
  assert.deepEqual(state.calls, ['someone/feed-a']);
  assert.equal(c.raw.duet, null);
  assert.equal(c.duetEtag, null);
});

test('Collector.refreshDuet: no feed configured means no fetch at all', async () => {
  const { c, state } = duetCollector({});
  state.cfg = null;
  await c.refreshDuet();
  assert.deepEqual(state.calls, []);
  assert.equal(c.raw.duet, null);
});

test('duetToast: one ask names its question, a batch makes one toast', () => {
  const ask = (id, title, question) => ({ id, title, state: 'ready_for_you', needs: question ? { kind: 'review', question } : null });
  assert.equal(duetToast([]), null);
  assert.deepEqual(duetToast([ask('a', 'Profile draft', 'Publish it?')]), { title: 'Duet needs you', body: 'Profile draft: Publish it?' });
  assert.equal(duetAskLine(ask('b', 'No question', null)), 'No question');
  const five = ['A', 'B', 'C', 'D', 'E'].map((t) => ask(t, t, 'q'));
  assert.deepEqual(duetToast(five), { title: 'Duet needs you (5)', body: 'A, B, C and 2 more' });
  assert.ok(!JSON.stringify(duetToast(five)).includes(String.fromCharCode(0x2014)));
});

test('endOfDaySummary: adds Duet asks, and a day with only Duet asks still reports', () => {
  const m = endOfDaySummary({ sessions: 2, cost: 0, duet: 1 });
  assert.equal(m.body, '2 sessions today. Claude Duet: 1 needs you.');
  assert.equal(endOfDaySummary({ sessions: 0, duet: 3 }).body, '0 sessions today. Claude Duet: 3 need you.');
  assert.equal(endOfDaySummary({ sessions: 0, duet: 0 }), null);
});

test('mobileState: Duet sends asks only, never task ids, channels, due dates or results', () => {
  const duet = duetView({ feed: parseDuetFeed(JSON.stringify({
    ...DUET_FEED,
    tasks: [
      { id: 'secret-task-id', title: 'Profile draft', state: 'ready_for_you', needs: { kind: 'input', question: 'Which photo?' }, channel: 'Private channel name', due: '2026-11-05' },
      { id: 'other-id', title: 'Working one', state: 'working', channel: 'Private channel name' },
    ],
    results: [{ taskId: 'result-task-id', title: 'Finished secret result', summary: 'Secret summary text' }],
  })).feed }, Date.parse('2026-10-28T16:00:00Z'));
  const out = mobileState({ liveSessions: [], duet });
  assert.deepEqual(out.duet.asks, [{ title: 'Profile draft', kind: 'input', question: 'Which photo?' }]);
  assert.equal(out.duet.needsYou, 1);
  assert.equal(out.duet.stale, false);
  const text = JSON.stringify(out);
  for (const leak of ['secret-task-id', 'other-id', 'result-task-id', 'Private channel name', '2026-11-05', 'Finished secret result', 'Secret summary text', 'Working one']) {
    assert.equal(text.includes(leak), false, leak);
  }
  assert.equal(mobileState({ liveSessions: [] }).duet, null);
});

// Toasts for Duet asks: nothing on the first read after a restart or a feed
// switch, one toast per fetch for asks that are new since the last read.
function duetNotifyCollector() {
  const { Collector } = require('../lib/collector');
  const c = new Collector();
  const state = { cfg: { repo: 'someone/feed-a' }, feeds: {}, toasts: [] };
  c.duetConfig = () => state.cfg;
  c.duetFetch = async (cfg) => ({ kind: 'ok', etag: null, feed: state.feeds[cfg.repo] });
  c.duetSend = (msg) => state.toasts.push(msg);
  const feed = (...asks) => ({ generatedAt: 1, expectedNextAt: null, results: [],
    tasks: asks.map(([id, kind]) => ({ id, title: `Task ${id}`, state: 'ready_for_you', needs: { kind, question: `Q ${id}?` } })) });
  return { c, state, feed };
}

test('Collector.notifyDuet: a restart replays nothing; a new ask toasts once', async () => {
  const { c, state, feed } = duetNotifyCollector();
  state.feeds['someone/feed-a'] = feed(['t1', 'review'], ['t2', 'input']);
  await c.refreshDuet();
  assert.equal(state.toasts.length, 0);
  assert.equal(c.events.filter((e) => e.kind === 'duet').length, 0);
  await c.refreshDuet();
  assert.equal(state.toasts.length, 0);
  state.feeds['someone/feed-a'] = feed(['t1', 'review'], ['t2', 'input'], ['t3', 'review']);
  await c.refreshDuet();
  assert.deepEqual(state.toasts.map((t) => t.body), ['Task t3: Q t3?']);
  assert.deepEqual(c.events.filter((e) => e.kind === 'duet').map((e) => e.body), ['Task t3: Q t3?']);
  await c.refreshDuet();
  assert.equal(state.toasts.length, 1);
  state.feeds['someone/feed-a'] = feed(['t1', 'input'], ['t2', 'input'], ['t3', 'review']);
  await c.refreshDuet();
  assert.equal(state.toasts.length, 2); // t1 changed from review to input: a new ask
});

test('Collector.notifyDuet: switching or clearing the feed never toasts its backlog', async () => {
  const { c, state, feed } = duetNotifyCollector();
  state.feeds['someone/feed-a'] = feed(['a1', 'review']);
  state.feeds['someone/feed-b'] = feed(['b1', 'review'], ['b2', 'input'], ['b3', 'review']);
  await c.refreshDuet();
  state.cfg = { repo: 'someone/feed-b' };
  await c.refreshDuet();
  assert.equal(state.toasts.length, 0);
  state.cfg = null;
  await c.refreshDuet();
  state.cfg = { repo: 'someone/feed-a' };
  await c.refreshDuet();
  assert.equal(state.toasts.length, 0);
  assert.equal(c.events.filter((e) => e.kind === 'duet').length, 0);
});
