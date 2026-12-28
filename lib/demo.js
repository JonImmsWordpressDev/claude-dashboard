'use strict';
// CLAUDE_DASH_DEMO=1: serve believable fake data instead of reading ~/.claude.
// For screenshots, demos, and trying the dashboard without any Claude history.
// Times are computed relative to now on every call so the board looks alive.
// Every project here is invented — the README screenshots are generated from
// this file so they never leak a real project name.

const MIN = 60000;
const HOUR = 3600000;
const DAY = 24 * HOUR;

const S1 = 'demo1111-1111-4111-8111-111111111111';
const S2 = 'demo2222-2222-4222-8222-222222222222';
const S3 = 'demo3333-3333-4333-8333-333333333333';
const S4 = 'demo4444-4444-4444-8444-444444444444';

let seq = 0;
const sid = () => `demo${String(++seq).padStart(4, '0')}-0000-4000-8000-000000000000`;

// One session row as it appears on a project card and in the digest.
function sess(now, o) {
  return {
    sessionId: o.id || sid(),
    estCost: o.cost,
    model: o.model,
    title: o.title,
    titleSource: 'ai',
    lastPrompt: o.prompt || o.title,
    awaySummary: o.summary || null,
    awaySummaryAt: o.summary ? now - o.ago : null,
    tasksSummary: o.tasks || null,
    changeCount: o.changes || 0,
    startedAt: now - o.ago - (o.ran || 40 * MIN),
    lastActivityAt: now - o.ago,
    worktree: o.worktree || null,
    resumeCommand: 'claude --resume demo',
  };
}

// One of `steps` every 7 seconds, so the Hive ticker moves in the demo.
function tick(now, steps) {
  const n = Math.floor(now / 7000);
  const [verb, target, tool] = steps[n % steps.length];
  return { verb, target, tool, at: n * 7000 };
}

function demoState() {
  seq = 0;
  const now = Date.now();
  const mk = (name, path, ago, git, spark, spend, sessions) => ({
    path,
    name,
    lastActivityAt: now - ago,
    isLive: ago < 5 * MIN,
    git,
    spend7d: spend,
    activity: { days: 14, counts: spark },
    sessions,
    stats: { sessionCount: sessions.length, promptCount: sessions.length * 11, lastCost: null },
  });
  return {
    generatedAt: now,
    plan: { tier: 'Max 20x' },
    quota: { utilization: 64, weeklyUtilization: 52, resetsAt: '2pm', weeklyResetsAt: 'Wed 9am' },
    jobs: [
      { jobId: 'b7e2c901', sessionId: S2, name: 'Migrate posts to the new block format', state: 'working', detail: 'converting shortcodes post by post; 41 of 120 done', projectName: 'Blog Engine', updatedAt: now - MIN, live: true, atRisk: null },
      { jobId: 'a41f0d3e', sessionId: 'demo5555-5555-4555-8555-555555555555', name: 'Fix the flaky checkout test', state: 'done', detail: 'race in the cart fixture; fixed and committed on the branch, not merged', projectName: 'Acme Storefront', updatedAt: now - 2 * HOUR, live: false,
        atRisk: { jobId: 'a41f0d3e', sessionId: 'demo5555-5555-4555-8555-555555555555', name: 'Fix the flaky checkout test', worktree: 'fix-flaky-checkout', branch: 'worktree-fix-flaky-checkout', changes: 1, onlyHere: 2 } },
    ],
    forecast: {
      session: { hitAt: now + 70 * MIN, projected: 128, resetsAt: now + 3 * HOUR, utilization: 64, basis: 'recent' },
      week: { hitAt: null, projected: 81, resetsAt: now + 3 * 24 * HOUR, utilization: 52, basis: 'average' },
    },
    weeklyCost: [31, 48, 22, 75, 61, 90, 84, 143],
    budget: { limit: 200, spent: 143, level: 75 },
    pinned: [
      { sessionId: S3, title: 'Design the onboarding flow', projectName: 'Acme Storefront', model: 'claude-opus-5', lastActivityAt: now - 3 * HOUR, changeCount: 3 },
    ],
    events: [
      { at: now - 4 * MIN, kind: 'needs you', project: 'Acme Storefront', body: 'Which payment provider should checkout use?' },
      { at: now - 14 * MIN, kind: 'still waiting', project: 'Acme Storefront', body: 'Waiting 60 minutes — Which payment provider should checkout use for the wallet flow?' },
      { at: now - 25 * MIN, kind: 'duet', project: 'Claude Duet', body: 'Draft the spring sale email: Send the draft to the list as written?' },
      { at: now - 38 * MIN, kind: 'stuck', project: 'Data Pipeline', body: 'Busy with no output for 20 minutes' },
      { at: now - 2 * HOUR, kind: 'budget', project: 'Weekly budget', body: '75% of your $200 budget (≈$143)' },
    ],
    // Claude Duet feed, as duetView() in lib/duet.js shapes it. Invented tasks only.
    duet: {
      generatedAt: now - 22 * MIN,
      stale: false,
      error: null,
      needsYou: 2,
      tasks: [
        { id: 'd_a1', title: 'Draft the spring sale email', state: 'ready_for_you', needs: { kind: 'review', question: 'Send the draft to the list as written?' }, channel: 'Main', priority: 'high', due: null, updatedAt: now - 25 * MIN },
        { id: 'd_b2', title: 'Pick a venue for the team offsite', state: 'ready_for_you', needs: { kind: 'input', question: 'Lakeside lodge or the city loft?' }, channel: 'Main', priority: null, due: null, updatedAt: now - 2 * HOUR },
        { id: 'd_d4', title: 'Renew the domain for the storefront', state: 'stopped', needs: null, channel: 'Main', priority: null, due: null, updatedAt: now - 5 * HOUR },
        { id: 'd_c3', title: 'Compare three CRM plans', state: 'working', needs: null, channel: 'Main', priority: null, due: null, updatedAt: now - 9 * MIN },
      ],
      results: [
        { taskId: 'd_e5', title: 'Summarize the vendor contract', summary: 'Two-page summary ready to read.', at: now - 3 * HOUR },
      ],
    },
    liveSessions: [
      {
        sessionId: S1, pid: 1111, cwd: '/demo/acme-storefront', projectPath: '/demo/acme-storefront',
        projectName: 'Acme Storefront', isWorktree: false, model: 'claude-opus-5',
        estCost: 24.6, burnRate: 11, assumed: false, context: { tokens: 412000, window: 1000000, pct: 41 }, tools: { total: 142, errors: 16 },
        title: 'Wire Stripe checkout into the cart', status: 'waiting',
        lastAction: { verb: 'asking you a question', target: '', tool: 'AskUserQuestion', at: now - 74 * MIN },
        hive: { label: 'the trier', why: '16 failed tool calls and still going', rank: 2, behind: 36.6 },
        waitingFor: null,
        waitingReason: { kind: 'question', text: 'Which payment provider should checkout use for the wallet flow?', options: ['Payment Request Button', 'Native per wallet'] },
        startedAt: now - 2 * HOUR - 10 * MIN, statusUpdatedAt: now - 74 * MIN, quietMin: null, waitingMin: 74,
        currentTask: null, tasksSummary: null, subagents: null, resumeCommand: 'claude --resume demo',
        agents: null,
      },
      {
        sessionId: S2, pid: 2222, cwd: '/demo/blog-engine', projectPath: '/demo/blog-engine',
        projectName: 'Blog Engine', isWorktree: false, model: 'claude-fable-5',
        estCost: 61.2, burnRate: 19, assumed: false, context: { tokens: 731000, window: 1000000, pct: 73 }, tools: { total: 388, errors: 0 },
        title: 'Migrate posts to the new block format', status: 'busy',
        lastAction: tick(now, [
          ['editing', 'convert-shortcodes.php', 'Edit'], ['running', 'Run the block validation suite', 'Bash'],
          ['reading', 'post-1042.html', 'Read'], ['searching for', '\\[gallery', 'Grep'], ['briefing an agent', 'Review converted posts 41 to 60', 'Agent'],
        ]),
        hive: { label: 'the delegator', why: 'handed work to 4 subagents', rank: 1, behind: null },
        background: { jobId: 'b7e2c901', detail: 'converting shortcodes post by post; 41 of 120 done', state: 'working' },
        waitingFor: null, waitingReason: null, startedAt: now - 3 * HOUR - 12 * MIN, statusUpdatedAt: now - MIN, quietMin: null, waitingMin: null,
        currentTask: { activeForm: 'Converting legacy shortcodes' },
        tasksSummary: { completed: 7, inProgress: 1, pending: 3 },
        subagents: { count: 4, mtok: 2.3 }, resumeCommand: 'claude --resume demo',
        agents: { team: 'block-migration', list: [
          { name: 'inventory', type: 'explore', model: 'claude-haiku-4-5', color: 'cyan', status: 'done' },
          { name: 'converter', type: 'general-purpose', model: 'claude-fable-5', color: 'blue', status: 'active' },
          { name: 'reviewer', type: 'code-review', model: 'claude-opus-5', color: 'purple', status: 'active' },
        ] },
      },
      {
        sessionId: S4, pid: 4444, cwd: '/demo/data-pipeline', projectPath: '/demo/data-pipeline',
        projectName: 'Data Pipeline', isWorktree: false, model: 'claude-sonnet-5',
        estCost: 3.4, burnRate: 9, assumed: false, context: { tokens: 186000, window: 1000000, pct: 19 }, tools: { total: 37, errors: 1 },
        title: 'Backfill the analytics warehouse', status: 'waiting',
        lastAction: { verb: 'running', target: 'node scripts/backfill.mjs --apply', tool: 'Bash', at: now - 2 * MIN },
        hive: { label: 'the new kid', why: 'started in the last 15 minutes', rank: 3, behind: 21.2 },
        waitingFor: null,
        waitingReason: { kind: 'permission', text: 'Bash node scripts/backfill.mjs --apply --from 2026-01-01' },
        startedAt: now - 12 * MIN, statusUpdatedAt: now - 2 * MIN, quietMin: null, waitingMin: null,
        currentTask: { activeForm: 'Applying the backfill' }, tasksSummary: { completed: 4, inProgress: 1, pending: 4 },
        subagents: null, resumeCommand: 'claude --resume demo',
        agents: null,
      },
    ],
    projects: [
      mk('Acme Storefront', '/demo/acme-storefront', 2 * MIN,
        { isRepo: true, branch: 'feature/checkout', dirty: 4, untracked: 1, ahead: 2, behind: 0 },
        [2, 5, 3, 8, 6, 9, 4, 7, 11, 6, 8, 12, 9, 14], 89.4, [
          sess(now, { id: S1, ago: 2 * MIN, cost: 24.6, model: 'claude-opus-5', title: 'Wire Stripe checkout into the cart',
            tasks: { completed: 5, inProgress: 1, pending: 2 }, changes: 3 }),
          sess(now, { id: S3, ago: 3 * HOUR, cost: 18.2, model: 'claude-opus-5', title: 'Design the onboarding flow',
            summary: 'Onboarding is three screens: account, store details, first product. Copy is still placeholder.',
            tasks: { completed: 9, inProgress: 0, pending: 1 }, changes: 3 }),
          sess(now, { ago: 30 * HOUR, cost: 11.05, model: 'claude-fable-5', title: 'Cart totals rounding bug' }),
          sess(now, { ago: 26 * HOUR, cost: 31.4, model: 'claude-opus-5', title: 'Split the product page into blocks' }),
          sess(now, { ago: 3 * DAY, cost: 4.12, model: 'claude-haiku-4-5', title: 'Bump dependencies and re-run the suite' }),
        ]),
      mk('Blog Engine', '/demo/blog-engine', 1 * MIN,
        { isRepo: true, branch: 'main', dirty: 0, untracked: 0, ahead: 0, behind: 0 },
        [0, 3, 1, 4, 2, 6, 3, 5, 2, 7, 4, 6, 8, 5], 31.7, [
          sess(now, { id: S2, ago: 1 * MIN, cost: 12.85, model: 'claude-fable-5', title: 'Migrate posts to the new block format',
            tasks: { completed: 7, inProgress: 1, pending: 3 }, changes: 3 }),
          sess(now, { ago: 28 * HOUR, cost: 6.4, model: 'claude-fable-5', title: 'Add reading time to post templates',
            summary: 'Reading time ships as a template part, cached with the post. Tests cover the empty-post case.' }),
          sess(now, { ago: 2 * DAY, cost: 8.9, model: 'claude-sonnet-5', title: 'Fix the RSS feed date format', worktree: 'rss-fix' }),
          sess(now, { ago: 4 * DAY, cost: 3.55, model: 'claude-haiku-4-5', title: 'Tidy the editor stylesheet' }),
        ]),
      mk('Claude Dashboard', '/demo/claude-dashboard', 38 * MIN,
        { isRepo: true, branch: 'main', dirty: 1, untracked: 0, ahead: 3, behind: 0 },
        [1, 4, 2, 6, 5, 3, 7, 9, 4, 8, 6, 10, 7, 9], 42.6, [
          sess(now, { ago: 38 * MIN, cost: 14.2, model: 'claude-opus-5', title: 'Refresh the README screenshots',
            summary: 'Screenshots now come from demo mode, so no real project names reach the repo.',
            tasks: { completed: 6, inProgress: 0, pending: 0 }, changes: 3 }),
          sess(now, { ago: 6 * HOUR, cost: 9.8, model: 'claude-fable-5', title: 'Incremental transcript scanning' }),
          sess(now, { ago: 2 * DAY, cost: 18.6, model: 'claude-opus-5', title: 'Add the command palette' }),
        ]),
      mk('Data Pipeline', '/demo/data-pipeline', 2 * MIN,
        { isRepo: true, branch: 'main', dirty: 2, untracked: 0, ahead: 1, behind: 0 },
        [1, 0, 2, 1, 3, 0, 2, 4, 1, 3, 2, 0, 5, 2], 18.2, [
          sess(now, { id: S4, ago: 2 * MIN, cost: 9.15, model: 'claude-sonnet-5', title: 'Backfill the analytics warehouse',
            tasks: { completed: 4, inProgress: 1, pending: 4 } }),
          sess(now, { ago: 30 * HOUR, cost: 5.7, model: 'claude-sonnet-5', title: 'Retry logic for the nightly job' }),
          sess(now, { ago: 5 * DAY, cost: 3.35, model: 'claude-haiku-4-5', title: 'Document the ingest schema' }),
        ]),
      mk('Design System', '/demo/design-system', 27 * HOUR,
        { isRepo: true, branch: 'tokens', dirty: 0, untracked: 3, ahead: 0, behind: 1 },
        [3, 2, 4, 1, 5, 2, 3, 6, 2, 4, 3, 5, 1, 4], 26.9, [
          sess(now, { ago: 27 * HOUR, cost: 16.4, model: 'claude-opus-5', title: 'Colour tokens for dark mode' }),
          sess(now, { ago: 4 * DAY, cost: 10.5, model: 'claude-fable-5', title: 'Rewrite the button component docs' }),
        ]),
      mk('Internal Tools', '/demo/internal-tools', 2 * DAY,
        { isRepo: true, branch: 'main', dirty: 0, untracked: 0, ahead: 0, behind: 0 },
        [0, 1, 0, 2, 1, 0, 3, 1, 0, 2, 1, 1, 0, 2], 12.4, [
          sess(now, { ago: 2 * DAY, cost: 7.2, model: 'claude-sonnet-5', title: 'Rota export as CSV' }),
          sess(now, { ago: 6 * DAY, cost: 5.2, model: 'claude-haiku-4-5', title: 'Fix the login redirect loop' }),
        ]),
      mk('Marketing Site', '/demo/marketing-site', 4 * DAY,
        { isRepo: true, branch: 'main', dirty: 0, untracked: 0, ahead: 0, behind: 0 },
        [2, 0, 1, 0, 3, 1, 0, 0, 2, 1, 0, 1, 0, 0], 9.6, [
          sess(now, { ago: 4 * DAY, cost: 6.1, model: 'claude-fable-5', title: 'Rebuild the pricing page' }),
          sess(now, { ago: 8 * DAY, cost: 3.5, model: 'claude-haiku-4-5', title: 'Compress the hero images' }),
        ]),
      mk('Dotfiles', '/demo/dotfiles', 3 * DAY,
        { isRepo: true, branch: 'main', dirty: 0, untracked: 0, ahead: 0, behind: 0 },
        [0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 0, 1], 2.1, [
          sess(now, { ago: 3 * DAY, cost: 2.1, model: 'claude-haiku-4-5', title: 'Move shell aliases into a module' }),
        ]),
      mk('Legacy Importer', '/demo/legacy-importer', 96 * DAY,
        { isRepo: true, branch: 'main', dirty: 0, untracked: 0, ahead: 0, behind: 0 },
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0, [
          sess(now, { ago: 96 * DAY, cost: 4.4, model: 'claude-sonnet-5', title: 'One-off CSV import for the old CRM' }),
        ]),
    ],
    errors: [],
  };
}

function demoStats() {
  const now = Date.now();
  const days = [];
  const costDays = [];
  for (let i = 181; i >= 0; i--) {
    const t = now - i * DAY;
    const c = Math.max(0, Math.round(6 + 6 * Math.sin(i / 3) + (i % 7 === 0 ? -6 : 0)));
    days.push({ t, c });
  }
  for (let i = 89; i >= 0; i--) {
    const t = now - i * DAY;
    const cost = Math.max(0, Math.round((12 + 10 * Math.sin(i / 4)) * 100) / 100);
    costDays.push({ t, cost, tokens: Math.round(cost * 800000) });
  }
  const hours = [0, 0, 0, 0, 0, 0, 1, 3, 8, 14, 18, 22, 19, 16, 20, 17, 12, 9, 6, 4, 3, 2, 1, 0];
  const heat = Array.from({ length: 7 }, (_, d) =>
    hours.map((h) => Math.max(0, Math.round(h * (d === 0 || d === 6 ? 0.3 : 1) * (0.7 + (d % 3) * 0.2)))));
  return {
    days,
    hours,
    heat,
    costDays,
    timeline: [
      { project: 'Acme Storefront', sessionId: S1, title: 'Wire Stripe checkout into the cart', start: now - 47 * MIN, end: now },
      { project: 'Blog Engine', sessionId: S2, title: 'Migrate posts to the new block format', start: now - 3 * HOUR, end: now },
      { project: 'Data Pipeline', sessionId: S3, title: 'Backfill the analytics warehouse', start: now - 9 * HOUR, end: now - 5 * HOUR },
    ],
    week: {
      sessions: 18, prompts: 84, cost: 143.2,
      projects: [
        { name: 'Acme Storefront', cost: 89.4 },
        { name: 'Claude Dashboard', cost: 42.6 },
        { name: 'Blog Engine', cost: 31.7 },
        { name: 'Design System', cost: 26.9 },
        { name: 'Data Pipeline', cost: 18.2 },
      ],
      models: ['claude-opus-5', 'claude-fable-5', 'claude-haiku-4-5'],
      busiestDay: 'Tuesday', busiestHour: 11,
      waits: [22, 31, 18, 4], typicalWait: 'under 2m',
      cacheHitRatio: 0.91,
      planValue: { label: 'Max 20x', weeklyPrice: 46.15, multiple: 3.1 },
    },
    byModel: {
      'claude-opus-5': { tokens: 310e6, cost: 412.5 },
      'claude-fable-5': { tokens: 120e6, cost: 388.1 },
      'claude-sonnet-5': { tokens: 88e6, cost: 61.4 },
      'claude-haiku-4-5': { tokens: 42e6, cost: 9.8 },
    },
    perProject: [
      { name: 'Acme Storefront', total: 501.3, models: { 'claude-opus-5': 402.2, 'claude-fable-5': 99.1 } },
      { name: 'Blog Engine', total: 214.6, models: { 'claude-fable-5': 214.6 } },
      { name: 'Claude Dashboard', total: 142.9, models: { 'claude-opus-5': 96.4, 'claude-fable-5': 46.5 } },
      { name: 'Design System', total: 88.1, models: { 'claude-opus-5': 61.2, 'claude-haiku-4-5': 26.9 } },
    ],
    topSessions: [
      { sessionId: S2, title: 'Migrate posts to the new block format', projectName: 'Blog Engine', projectPath: '/demo/blog-engine', model: 'claude-fable-5', cost: 61.2, lastActivityAt: now - MIN },
      { sessionId: S1, title: 'Wire Stripe checkout into the cart', projectName: 'Acme Storefront', projectPath: '/demo/acme-storefront', model: 'claude-opus-5', cost: 24.6, lastActivityAt: now - 2 * MIN },
      { sessionId: S3, title: 'Design the onboarding flow', projectName: 'Acme Storefront', projectPath: '/demo/acme-storefront', model: 'claude-opus-5', cost: 18.9, lastActivityAt: now - 3 * HOUR },
    ],
    totals: { sessions: 212, prompts: 1841, cost: 810.4 },
  };
}

// `after` mirrors the live-follow poll: once the viewer has the canned
// transcript there is nothing new, so return an empty tail instead of
// re-sending every event.
function demoSessionInner(id, after) {
  const now = Date.now();
  if (id === S2) return blogSession(now, after);
  if (id === S4) return pipelineSession(now, after);
  return {
    sessionId: S1,
    title: 'Wire Stripe checkout into the cart',
    projectName: 'Acme Storefront',
    changeCount: 3,
    truncatedTurns: 0,
    nextOffset: 1,
    events: after ? [] : [
      { kind: 'user', ts: now - 47 * MIN, text: 'Add Stripe checkout to the cart page. Keep the guest flow working.' },
      { kind: 'assistant', ts: now - 46 * MIN, text: "I'll start with the payment intent endpoint, then wire the cart button to it.\n\nPlan:\n\n1. `POST /api/checkout` creating the intent server-side\n2. Cart button calls it and redirects to the hosted page\n3. Webhook marks the order paid\n\nGuest carts already carry a session id, so nothing changes for signed-out users." },
      { kind: 'tool', ts: now - 45 * MIN, name: 'Read', input: 'src/cart/CartPage.tsx' },
      { kind: 'tool', ts: now - 45 * MIN, name: 'Grep', input: 'createPaymentIntent' },
      { kind: 'tool', ts: now - 44 * MIN, name: 'Edit', input: 'src/api/checkout.ts' },
      { kind: 'tool', ts: now - 43 * MIN, name: 'Bash', input: 'npm test -- checkout' },
      { kind: 'assistant', ts: now - 40 * MIN, text: 'Endpoint is in with tests. The cart button now creates a payment intent and redirects.\n\n```ts\nexport async function createCheckout(cart: Cart) {\n  const intent = await stripe.paymentIntents.create({\n    amount: totalInMinorUnits(cart),\n    currency: cart.currency,\n    metadata: { cartId: cart.id },\n  });\n  return intent.client_secret;\n}\n```\n\nAll 14 checkout tests pass.' },
      { kind: 'note', ts: now - 39 * MIN, text: 'Checkout endpoint merged with tests. Guest flow untouched. Next: the wallet buttons.' },
      { kind: 'user', ts: now - 12 * MIN, text: 'Nice. What about Apple Pay?' },
      { kind: 'tool', ts: now - 11 * MIN, name: 'Read', input: 'src/cart/PaymentButtons.tsx' },
      { kind: 'assistant', ts: now - 5 * MIN, text: 'Two options: Stripe Payment Request Button (fastest — one component, handles Apple Pay and Google Pay together) or a native integration per wallet.\n\nThe Payment Request Button reuses the intent we already create, so it is roughly an afternoon. Native gets you more control over the sheet and costs a week.\n\nWhich payment provider should checkout use for the wallet flow?' },
    ],
  };
}

const DEMO_USAGE = {
  cost: 61.2, tokens: 14_300_000, cacheHitRatio: 0.93,
  byModel: [
    { model: 'claude-fable-5', input: 210_000, output: 480_000, cacheRead: 11_900_000, cacheCreation: 640_000, cost: 55.9 },
    { model: 'claude-haiku-4-5', input: 120_000, output: 90_000, cacheRead: 860_000, cacheCreation: 0, cost: 5.3 },
  ],
  subagents: { count: 4, cost: 5.3, tokens: 1_070_000 },
  assumedModels: [],
  context: { tokens: 731000, window: 1000000, pct: 73 },
  tools: { total: 388, errors: 0, byName: [{ name: 'Edit', count: 141, errors: 0 }, { name: 'Read', count: 122, errors: 0 }, { name: 'Bash', count: 79, errors: 0 }, { name: 'Grep', count: 46, errors: 0 }] },
};

// Per-session usage, so a transcript's cost badge matches its row on the
// board (S1 Acme $24.60, S4 Data Pipeline $3.40); everything else gets the
// Blog Engine block.
const DEMO_USAGE_BY_ID = {
  [S1]: {
    cost: 24.6, tokens: 6_200_000, cacheHitRatio: 0.91,
    byModel: [{ model: 'claude-opus-5', input: 140_000, output: 210_000, cacheRead: 5_400_000, cacheCreation: 450_000, cost: 24.6 }],
    subagents: null, assumedModels: [],
    context: { tokens: 412000, window: 1000000, pct: 41 },
    tools: { total: 142, errors: 3, byName: [{ name: 'Read', count: 58, errors: 0 }, { name: 'Edit', count: 41, errors: 1 }, { name: 'Bash', count: 29, errors: 2 }, { name: 'Grep', count: 14, errors: 0 }] },
  },
  [S4]: {
    cost: 3.4, tokens: 2_100_000, cacheHitRatio: 0.88,
    byModel: [{ model: 'claude-sonnet-5', input: 60_000, output: 70_000, cacheRead: 1_850_000, cacheCreation: 120_000, cost: 3.4 }],
    subagents: null, assumedModels: [],
    context: { tokens: 186000, window: 1000000, pct: 19 },
    tools: { total: 37, errors: 1, byName: [{ name: 'Bash', count: 21, errors: 1 }, { name: 'Read', count: 12, errors: 0 }, { name: 'Edit', count: 4, errors: 0 }] },
  },
};

// The usage block rides only on the initial load, like the real endpoint.
function demoSession(id, after) {
  const t = demoSessionInner(id, after);
  return after ? t : { ...t, usage: DEMO_USAGE_BY_ID[id] || DEMO_USAGE };
}

function blogSession(now, after) {
  return {
    sessionId: S2,
    title: 'Migrate posts to the new block format',
    projectName: 'Blog Engine',
    changeCount: 3,
    truncatedTurns: 0,
    nextOffset: 1,
    agents: { team: 'block-migration', list: [
      { name: 'inventory', type: 'explore', model: 'claude-haiku-4-5', color: 'cyan', status: 'done' },
      { name: 'converter', type: 'general-purpose', model: 'claude-fable-5', color: 'blue', status: 'done' },
      { name: 'reviewer', type: 'code-review', model: 'claude-opus-5', color: 'purple', status: 'done' },
    ] },
    events: after ? [] : [
      { kind: 'user', ts: now - 3 * HOUR, text: 'Convert the legacy shortcodes in old posts to real blocks. Do it post by post so we can stop halfway.' },
      { kind: 'assistant', ts: now - 3 * HOUR + 2 * MIN, text: 'Starting with an inventory of which shortcodes actually appear, then a converter per shortcode. Nothing is written until a post round-trips cleanly.' },
      { kind: 'tool', ts: now - 2 * HOUR - 50 * MIN, name: 'Grep', input: '\\[[a-z_]+' },
      { kind: 'tool', ts: now - 2 * HOUR - 44 * MIN, name: 'Write', input: 'scripts/convert-shortcodes.mjs' },
      { kind: 'assistant', ts: now - 2 * HOUR - 10 * MIN, text: 'Six shortcodes cover 94% of posts: `gallery`, `caption`, `pullquote`, `embed`, `code`, `columns`. The long tail is 11 posts I will flag rather than guess at.' },
      { kind: 'tool', ts: now - 90 * MIN, name: 'Bash', input: 'node scripts/convert-shortcodes.mjs --dry-run' },
      { kind: 'assistant', ts: now - 80 * MIN, text: 'Dry run over 412 posts: 401 convert cleanly, 11 need a look. Writing the converted content now, one post per transaction.' },
      { kind: 'note', ts: now - 40 * MIN, text: 'Converter written and dry-run clean. Applying to posts in batches of 25.' },
      { kind: 'tool', ts: now - 4 * MIN, name: 'Bash', input: 'node scripts/convert-shortcodes.mjs --apply --batch 25' },
    ],
  };
}

function pipelineSession(now, after) {
  return {
    sessionId: S4,
    title: 'Backfill the analytics warehouse',
    projectName: 'Data Pipeline',
    truncatedTurns: 0,
    nextOffset: 1,
    events: after ? [] : [
      { kind: 'user', ts: now - 22 * MIN, text: 'Backfill the warehouse from January. Dry-run first, then apply.' },
      { kind: 'tool', ts: now - 20 * MIN, name: 'Bash', input: 'node scripts/backfill.mjs --dry-run --from 2026-01-01' },
      { kind: 'assistant', ts: now - 6 * MIN, text: 'Dry run is clean: 1.2M rows, no schema drift. Applying now — this writes to the warehouse, so it needs your approval.' },
      { kind: 'tool', ts: now - 2 * MIN, name: 'Bash', input: 'node scripts/backfill.mjs --apply --from 2026-01-01' },
    ],
  };
}

// Canned change list + diffs for the transcript viewer's changes panel.
function demoChanges(id, file) {
  const now = Date.now();
  const files = [
    { n: 0, path: '/demo/acme-storefront/src/api/checkout.ts', rel: 'src/api/checkout.ts', versions: [1, 2], first: now - 44 * MIN, last: now - 40 * MIN, exists: true, missingBackup: false, added: 7, removed: 2, tooLarge: false },
    { n: 1, path: '/demo/acme-storefront/src/cart/CartPage.tsx', rel: 'src/cart/CartPage.tsx', versions: [1], first: now - 42 * MIN, last: now - 42 * MIN, exists: true, missingBackup: false, added: 4, removed: 1, tooLarge: false },
    { n: 2, path: '/demo/acme-storefront/src/cart/legacy-checkout.ts', rel: 'src/cart/legacy-checkout.ts', versions: [1], first: now - 41 * MIN, last: now - 41 * MIN, exists: false, missingBackup: false, added: 0, removed: 4, tooLarge: false },
  ];
  if (file === null || file === undefined) return { sessionId: id, files };
  const n = Number(file) || 0;
  const f = files[n] || files[0];
  return {
    sessionId: id, path: f.path, rel: f.rel, from: 1, to: 'disk', added: f.added, removed: f.removed, truncated: false, tooLarge: false,
    hunks: f.n === 0
      ? [{ aStart: 1, aLines: 5, bStart: 1, bLines: 10, lines: [
          [' ', "import { stripe } from '../lib/stripe';"],
          [' ', ''],
          ['-', 'export async function createCheckout(cart) {'],
          ['-', "  throw new Error('not implemented');"],
          ['+', 'export async function createCheckout(cart: Cart) {'],
          ['+', '  const intent = await stripe.paymentIntents.create({'],
          ['+', '    amount: totalInMinorUnits(cart),'],
          ['+', '    currency: cart.currency,'],
          ['+', '    metadata: { cartId: cart.id },'],
          ['+', '  });'],
          ['+', '  return intent.client_secret;'],
          [' ', '}'],
        ] }]
      : f.n === 1
        ? [{ aStart: 12, aLines: 4, bStart: 12, bLines: 7, lines: [
            [' ', '  const total = useCartTotal(cart);'],
            [' ', '  return ('],
            ['-', '    <button onClick={() => legacyCheckout(cart)}>Checkout</button>'],
            ['+', '    <button onClick={async () => {'],
            ['+', '      const secret = await createCheckout(cart);'],
            ['+', '      redirectToHostedPage(secret);'],
            ['+', '    }}>Checkout</button>'],
            [' ', '  );'],
          ] }]
        : [{ aStart: 1, aLines: 4, bStart: 1, bLines: 0, lines: [['-', 'export function legacyCheckout(cart) {'], ['-', '  // replaced by src/api/checkout.ts'], ['-', '  return redirect("/checkout/legacy");'], ['-', '}']] }],
  };
}

function demoInventory() {
  const now = Date.now();
  return {
    plugins: [
      { id: 'superpowers@claude-plugins-official', name: 'superpowers', marketplace: 'claude-plugins-official', version: '6.3.0', installedAt: now - 40 * DAY, lastUpdated: now - 2 * DAY, enabled: true, installed: true, stale: false },
      { id: 'playwright@claude-plugins-official', name: 'playwright', marketplace: 'claude-plugins-official', version: 'f0dce59fec06', installedAt: now - 90 * DAY, lastUpdated: now - 20 * DAY, enabled: true, installed: true, stale: true },
      { id: 'frontend-design@claude-plugins-official', name: 'frontend-design', marketplace: 'claude-plugins-official', version: 'f0dce59fec06', installedAt: now - 60 * DAY, lastUpdated: now - 2 * DAY, enabled: true, installed: true, stale: false },
      { id: 'figma@claude-plugins-official', name: 'figma', marketplace: 'claude-plugins-official', version: '2.2.111', installedAt: now - 30 * DAY, lastUpdated: now - 2 * DAY, enabled: false, installed: true, stale: false },
      { id: 'code-review@claude-code-plugins', name: 'code-review', marketplace: 'claude-code-plugins', version: null, installedAt: null, lastUpdated: null, enabled: false, installed: false, stale: false },
    ],
    marketplaces: [
      { name: 'claude-plugins-official', repo: 'anthropics/claude-plugins-official', lastUpdated: now - 2 * DAY },
      { name: 'claude-code-plugins', repo: 'anthropics/claude-code', lastUpdated: now - 2 * DAY },
    ],
    mcp: [
      { name: 'playwright', scope: 'mcp.json', projects: ['/demo/acme-storefront'], disabledIn: [], active: true, type: 'stdio', command: 'npx', args: 1, url: null, needsAuth: false },
      { name: 'ruflo', scope: 'project', projects: ['/demo/acme-storefront', '/demo/blog-engine'], disabledIn: [], active: true, type: 'stdio', command: 'ruflo', args: 0, url: null, needsAuth: false },
      { name: 'claude.ai Sentry', scope: 'claude.ai', projects: [], disabledIn: [], active: true, type: 'remote', command: null, args: 0, url: null, needsAuth: true },
    ],
    summary: { plugins: 4, enabled: 3, servers: 3, disabled: 0, needAuth: 1 },
  };
}

// A believable toolset for the demo project drawer.
function demoToolset() {
  const local = '.claude/settings.local.json';
  const rec = (label, obj) => ({ label, text: JSON.stringify(obj, null, 2), target: local });
  const mcpRec = (name, on) => ({ label: `${on ? 'disable' : 'enable'} MCP server ${name}`, text: `Run /mcp inside a Claude session in this project and toggle ${name}.`, target: 'a Claude session in this project' });
  return {
    files: { managed: false, local: true, project: true, user: true },
    audit: [
      { level: 'warn', text: 'plugin ado-skills is enabled by user settings but not installed' },
      { level: 'info', text: 'agent reviewer (project) shadows plugin:ecc' },
    ],
    plugins: [
      { name: 'superpowers', kind: 'plugin', enabled: true, source: 'user', pluginId: 'superpowers@claude-plugins-official', decidedBy: 'user', shadowed: [], description: null, installed: true, stale: false, recipe: rec('disable plugin superpowers', { enabledPlugins: { 'superpowers@claude-plugins-official': false } }) },
      { name: 'ecc', kind: 'plugin', enabled: true, source: 'user', pluginId: 'ecc@claude-plugins-official', decidedBy: 'local', shadowed: [], description: null, installed: true, stale: false, recipe: rec('disable plugin ecc', { enabledPlugins: { 'ecc@claude-plugins-official': false } }) },
      { name: 'ado-skills', kind: 'plugin', enabled: true, source: 'user', pluginId: 'ado-skills@bt-ai-tools', decidedBy: 'user', shadowed: [], description: null, installed: false, stale: false, recipe: rec('disable plugin ado-skills', { enabledPlugins: { 'ado-skills@bt-ai-tools': false } }) },
      { name: 'figma', kind: 'plugin', enabled: false, source: 'user', pluginId: 'figma@claude-plugins-official', decidedBy: 'project', shadowed: [], description: null, installed: true, stale: false, recipe: rec('enable plugin figma', { enabledPlugins: { 'figma@claude-plugins-official': true } }) },
    ],
    agents: [
      { name: 'reviewer', kind: 'agent', enabled: true, source: 'project', pluginId: null, decidedBy: 'default', shadowed: ['plugin:ecc'], description: 'Reviews a diff for correctness', recipe: rec('disable agent reviewer', { permissions: { deny: ['Agent(reviewer)'] } }) },
      { name: 'code-explorer', kind: 'agent', enabled: true, source: 'plugin', pluginId: 'ecc@claude-plugins-official', decidedBy: 'default', shadowed: [], description: 'Traces execution paths', recipe: rec('disable agent code-explorer', { permissions: { deny: ['Agent(ecc:code-explorer)'] } }) },
      { name: 'planner', kind: 'agent', enabled: false, source: 'user', pluginId: null, decidedBy: 'local', shadowed: [], description: null, recipe: { label: 'enable agent planner', text: 'Remove the "Agent(planner)" (or "Task(planner)") entry from permissions.deny in .claude/settings.local.json.', target: local } },
    ],
    skills: [
      { name: 'brainstorming', kind: 'skill', enabled: true, mode: null, source: 'plugin', pluginId: 'superpowers@claude-plugins-official', decidedBy: 'plugin', shadowed: [], description: 'Design before code', recipe: rec('disable plugin superpowers', { enabledPlugins: { 'superpowers@claude-plugins-official': false } }) },
      { name: 'deploy', kind: 'skill', enabled: true, mode: 'user-invocable-only', source: 'project', pluginId: null, decidedBy: 'local', shadowed: [], description: 'Ship to staging', recipe: rec('turn off skill deploy', { skillOverrides: { deploy: 'off' } }) },
      { name: 'legacy-notes', kind: 'skill', enabled: false, mode: 'off', source: 'user', pluginId: null, decidedBy: 'user', shadowed: [], description: null, recipe: rec('turn on skill legacy-notes', { skillOverrides: { 'legacy-notes': 'on' } }) },
    ],
    mcp: [
      { name: 'github', kind: 'mcp', enabled: true, source: 'global', pluginId: null, decidedBy: 'default', shadowed: [], description: 'http · https://api.githubcopilot.com/…', needsAuth: false, recipe: mcpRec('github', true) },
      { name: 'postgres', kind: 'mcp', enabled: false, source: 'project', pluginId: null, decidedBy: 'claude.json', shadowed: [], description: 'stdio', needsAuth: false, recipe: mcpRec('postgres', false) },
    ],
  };
}

// Project slide-over for the demo: commits with their cost split from the
// sessions that made them (see commitCosts in lib/gitlog.js).
function demoProject() {
  const now = Date.now();
  const c = (sha, ago, subject, stat, cost, title, n) => ({
    sha, ts: now - ago, subject, author: 'Demo', claude: cost != null, stat,
    ...(cost != null ? { cost, costFrom: [{ sessionId: S1, title, commits: n }], sessionId: S1, sessionTitle: title } : {}),
  });
  return {
    path: '/demo/acme-storefront', sessions: [], muted: false,
    claudeMd: [], memory: [], skills: [], agents: [], commands: [], settings: {},
    toolset: demoToolset(),
    commits: [
      c('9f3c2a1', 6 * MIN, 'Checkout: create the payment intent server-side', '3 files changed, 64 insertions(+), 9 deletions(-)', 8.2, 'Wire Stripe checkout into the cart', 3),
      c('41be07d', 22 * MIN, 'Cart: call the checkout endpoint and redirect', '2 files changed, 31 insertions(+), 4 deletions(-)', 8.2, 'Wire Stripe checkout into the cart', 3),
      c('c0d9e55', 41 * MIN, 'Remove the legacy checkout page', '1 file changed, 0 insertions(+), 212 deletions(-)', 8.2, 'Wire Stripe checkout into the cart', 3),
      c('77a1f30', 3 * HOUR, 'Onboarding: account and store screens', '6 files changed, 240 insertions(+), 12 deletions(-)', 9.1, 'Design the onboarding flow', 2),
      c('e52b8c4', 3 * HOUR + 40 * MIN, 'Onboarding: first-product screen', '3 files changed, 118 insertions(+), 3 deletions(-)', 9.1, 'Design the onboarding flow', 2),
      c('1a6d9f2', 26 * HOUR, 'Bump dependencies', '2 files changed, 14 insertions(+), 14 deletions(-)', null),
    ],
    commitSummary: { total: 6, withSession: 5, perCommit: 8.56, noCommitSpend: 3.4 },
  };
}


// Hall of Fame: the same shape lib/fame.js returns, over invented sessions.
function demoFame() {
  const now = Date.now();
  const e = (sessionId, title, projectName, model, label, ago) => ({ sessionId, title, projectName, model, label, lastActivityAt: now - ago });
  const mig = ['demo2222-2222-4222-8222-222222222222', 'Migrate posts to the new block format', 'Blog Engine', 'claude-fable-5'];
  const cart = ['demo6666-6666-4666-8666-666666666666', 'Cart totals rounding bug', 'Acme Storefront', 'claude-fable-5'];
  const split = ['demo7777-7777-4777-8777-777777777777', 'Split the product page into blocks', 'Acme Storefront', 'claude-opus-5'];
  const rss = ['demo8888-8888-4888-8888-888888888888', 'Fix the RSS feed date format', 'Blog Engine', 'claude-sonnet-5'];
  const deps = ['demo9999-9999-4999-8999-999999999999', 'Bump dependencies and re-run the suite', 'Acme Storefront', 'claude-haiku-4-5'];
  const onb = ['demo3333-3333-4333-8333-333333333333', 'Design the onboarding flow', 'Acme Storefront', 'claude-opus-5'];
  return {
    days: 30, sessions: 23, commits: 41,
    awards: [
      { key: 'shipped', title: 'Most commits shipped', blurb: 'commits made while the session was working', entries: [
        e(...split, '11 commits', 26 * HOUR), e(...mig, '8 commits', MIN), e(...cart, '6 commits', 30 * HOUR)] },
      { key: 'value', title: 'Best value', blurb: 'lowest cost per commit, three commits or more', entries: [
        e(...deps, '$0.82 per commit', 3 * DAY), e(...cart, '$1.84 per commit', 30 * HOUR), e(...rss, '$2.23 per commit', 2 * DAY)] },
      { key: 'grinder', title: 'The grinder', blurb: 'most tool calls in one session', entries: [
        e(...mig, '388 tool calls', MIN), e(...split, '301 tool calls', 26 * HOUR), e(...onb, '164 tool calls', 3 * HOUR)] },
      { key: 'clean', title: 'Cleanest run', blurb: 'fewest failed tool calls, fifty calls or more', entries: [
        e(...mig, '388 calls, 0 failed', MIN), e(...rss, '92 calls, 0 failed', 2 * DAY), e(...split, '301 calls, 2 failed', 26 * HOUR)] },
      { key: 'delegator', title: 'The delegator', blurb: 'most subagents handed work', entries: [
        e(...mig, '4 subagents', MIN), e(...split, '3 subagents', 26 * HOUR)] },
      { key: 'reach', title: 'Widest reach', blurb: 'most files edited', entries: [
        e(...split, '27 files edited', 26 * HOUR), e(...mig, '19 files edited', MIN), e(...onb, '9 files edited', 3 * HOUR)] },
      { key: 'spender', title: 'Big spender', blurb: 'highest list-price value', entries: [
        e(...mig, '$61.20', MIN), e(...split, '$31.40', 26 * HOUR), e(...onb, '$18.20', 3 * HOUR)] },
    ],
  };
}

module.exports = { demoState, demoStats, demoSession, demoChanges, demoInventory, demoToolset, demoProject, demoFame };

