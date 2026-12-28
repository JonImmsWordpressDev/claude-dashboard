'use strict';
// Claude Duet lane: a read-only snapshot that Claude Duet writes to a private
// GitHub repo, fetched with the user's own `gh` login. Opt-in via
// config.duetFeed; with no feed configured nothing here ever runs.
//
// Everything except fetchDuetFeed/resolveGh is pure and covered by
// test/pure-logic.test.js.
const { execFile } = require('child_process');
const path = require('path');

const SCHEMA = 'mission-control.duet-feed';
const MAJOR = 1;
const STATES = new Set(['ready_for_you', 'working', 'stopped', 'up_next']);
const NEEDS = new Set(['review', 'input']);
const PRIORITIES = new Set(['high', 'medium', 'low']);
const MAX_BYTES = 256 * 1024;
const MAX_TASKS = 50;
const MAX_RESULTS = 10;
const STALE_GRACE_MS = 30 * 60 * 1000;
const STALE_DEFAULT_MS = 6 * 60 * 60 * 1000;
// LaunchAgents get a bare PATH (install.sh bakes in node only), so look in
// Homebrew's dirs too.
const GH_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const FILE_RE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._/-]{1,200}\.json$/;
const REF_RE = /^(?!.*\.\.)(?![/-])[A-Za-z0-9._/-]{1,100}$/;
const ETAG_RE = /^(W\/)?"[^"\r\n]{1,200}"$/;

const clamp = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const isoMs = (s) => {
  if (typeof s !== 'string') return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
};

// Config shape check. Runs on POST /api/config and on every fetch, because
// config.json is hand-editable. Returns a clean { repo, path, ref } or null.
function validFeedConfig(c) {
  if (!c || typeof c !== 'object') return null;
  const repo = String(c.repo || '');
  const file = String(c.path || 'feed.json');
  const ref = String(c.ref || 'main');
  if (!REPO_RE.test(repo) || !FILE_RE.test(file) || !REF_RE.test(ref)) return null;
  return { repo, path: file, ref };
}

// Settings patch -> next config, for config.js updateConfig(). null turns the
// feed off; a malformed feed object is ignored so a bad save keeps the old one.
function applyDuetPatch(next, patch) {
  if (!patch || typeof patch !== 'object') return next;
  if (patch.duetFeed === null) next.duetFeed = null;
  else if (patch.duetFeed && typeof patch.duetFeed === 'object') {
    const feed = validFeedConfig(patch.duetFeed);
    if (feed) next.duetFeed = feed;
  }
  if (typeof patch.duetNotify === 'boolean') next.duetNotify = patch.duetNotify;
  return next;
}

// Feed text -> { ok: true, feed } or { ok: false, error }. Unknown fields are
// ignored; a newer major version is refused rather than guessed at.
function parseDuetFeed(text) {
  if (typeof text !== 'string' || !text || Buffer.byteLength(text) > MAX_BYTES) {
    return { ok: false, error: 'feed is empty or over 256 KB' };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'feed is not valid JSON' };
  }
  if (!raw || typeof raw !== 'object' || raw.schema !== SCHEMA) return { ok: false, error: 'not a Mission Control Duet feed' };
  if (!Number.isInteger(raw.version) || raw.version < 1) return { ok: false, error: 'feed has no valid version' };
  if (raw.version > MAJOR) return { ok: false, error: `feed version ${raw.version} needs a newer dashboard` };
  const generatedAt = isoMs(raw.generatedAt);
  if (!generatedAt) return { ok: false, error: 'feed has no generatedAt' };

  const tasks = (Array.isArray(raw.tasks) ? raw.tasks : [])
    .filter((t) => t && STATES.has(t.state) && clamp(t.id, 40) && clamp(t.title, 120))
    .slice(0, MAX_TASKS)
    .map((t) => ({
      id: clamp(t.id, 40),
      title: clamp(t.title, 120),
      state: t.state,
      needs: t.needs && NEEDS.has(t.needs.kind) ? { kind: t.needs.kind, question: clamp(t.needs.question, 200) } : null,
      channel: clamp(t.channel, 40) || null,
      priority: PRIORITIES.has(t.priority) ? t.priority : null,
      due: typeof t.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : null,
      updatedAt: isoMs(t.updatedAt),
    }));
  const results = (Array.isArray(raw.results) ? raw.results : [])
    .filter((r) => r && clamp(r.title, 120))
    .slice(0, MAX_RESULTS)
    .map((r) => ({ taskId: clamp(r.taskId, 40) || null, title: clamp(r.title, 120), summary: clamp(r.summary, 200), at: isoMs(r.at) }));
  return { ok: true, feed: { generatedAt, expectedNextAt: isoMs(raw.expectedNextAt), tasks, results } };
}

// gh api args for the Contents API, raw media type, conditional on the last
// ETag. Every piece comes from validFeedConfig, never from a request.
function ghArgs(cfg, etag) {
  const endpoint = `repos/${cfg.repo}/contents/${cfg.path}?ref=${encodeURIComponent(cfg.ref)}`;
  const args = ['api', endpoint, '--include', '-H', 'Accept: application/vnd.github.raw+json'];
  if (typeof etag === 'string' && ETAG_RE.test(etag)) args.push('-H', `If-None-Match: ${etag}`);
  return args;
}

// `gh api --include` output: status line, headers, blank line, body. gh
// prints this even when it exits non-zero on a 4xx or 304.
function splitHttp(stdout) {
  const s = String(stdout || '');
  const m = /\r?\n\r?\n/.exec(s);
  const head = m ? s.slice(0, m.index) : s;
  const body = m ? s.slice(m.index + m[0].length) : '';
  const [statusLine, ...lines] = head.split(/\r?\n/);
  const status = /^HTTP\/[\d.]+ (\d{3})/.exec(statusLine || '');
  const headers = {};
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
  }
  return { status: status ? Number(status[1]) : null, headers, body };
}

// One fetch outcome from gh's exit error, stdout and stderr. Pure, so the
// 200 / 304 / 401 / 404 handling is testable without gh.
function interpretFetch(err, stdout, stderr) {
  const res = splitHttp(stdout);
  if (res.status === 304) return { kind: 'not-modified' };
  if (err || res.status !== 200) {
    const why = res.status === 404 ? 'feed not found (repo, path or branch, or gh lacks access)'
      : res.status === 401 ? 'gh is not signed in. Run gh auth login.'
      : String(stderr || (err && err.message) || `GitHub responded ${res.status}`).split('\n')[0];
    return { kind: 'error', error: why.slice(0, 160) };
  }
  const parsed = parseDuetFeed(res.body);
  if (!parsed.ok) return { kind: 'error', error: parsed.error };
  return { kind: 'ok', feed: parsed.feed, etag: ETAG_RE.test(res.headers.etag || '') ? res.headers.etag : null };
}

function resolveGh() {
  const { findOnPath } = require('./config'); // lazy: config.js will require this module to validate duetFeed
  const pathEnv = [process.env.PATH || '', ...GH_DIRS].join(path.delimiter);
  return findOnPath('gh', pathEnv) || (process.platform === 'win32' ? findOnPath('gh.exe', pathEnv) : null);
}

// One fetch. Never throws; the collector keeps the last good feed on error.
function fetchDuetFeed(cfg, etag) {
  return new Promise((resolve) => {
    const gh = resolveGh();
    if (!gh) return resolve({ kind: 'error', error: 'gh not found. Install it with brew install gh, then gh auth login.' });
    execFile(gh, ghArgs(cfg, etag), { timeout: 10000, maxBuffer: MAX_BYTES * 2 }, (err, stdout, stderr) => {
      resolve(interpretFetch(err, stdout, stderr));
    });
  });
}

// Settings status line: is a feed set, when did it last answer, what failed.
// ghPath is resolveGh()'s answer, passed in so this stays pure.
function duetStatus(cfgFeed, raw, ghPath) {
  const feed = validFeedConfig(cfgFeed);
  return {
    configured: !!feed,
    repo: feed ? feed.repo : null,
    lastOkAt: (raw && raw.lastOkAt) || null,
    error: (raw && raw.error) || null,
    gh: !!ghPath,
  };
}

const RANK = { ready_for_you: 0, stopped: 1, working: 2, up_next: 3 };

// State slice for the board: tasks that need you first, newest first within
// a state. `stale` is a boolean so the SSE fingerprint moves once when the
// feed goes stale, not on every poll.
function duetView(raw, now) {
  if (!raw || !raw.feed) return null;
  const f = raw.feed;
  const dueBy = (f.expectedNextAt || f.generatedAt + STALE_DEFAULT_MS) + STALE_GRACE_MS;
  const tasks = [...f.tasks].sort((a, b) => RANK[a.state] - RANK[b.state] || (b.updatedAt || 0) - (a.updatedAt || 0));
  return {
    generatedAt: f.generatedAt,
    stale: now > dueBy,
    error: raw.error || null,
    needsYou: tasks.filter((t) => t.state === 'ready_for_you').length,
    tasks,
    results: f.results,
  };
}

// A task is a new ask when it enters ready_for_you or its needs.kind changes;
// a reworded question alone is the same ask.
const askKey = (t) => `${t.id}:${t.needs ? t.needs.kind : ''}`;

// Same contract as notify.newlyWaiting: prev null (first successful fetch
// after startup) never fires, so restarts don't replay notifications.
function newDuetAsks(prev, tasks) {
  if (prev === null) return [];
  return tasks.filter((t) => t.state === 'ready_for_you' && !prev.has(askKey(t)));
}

// The catch-up line for one new ask, and the one toast for a batch of them:
// a backlog that arrives at once makes one notification, not one each.
function duetAskLine(t) {
  return t.needs && t.needs.question ? `${t.title}: ${t.needs.question}` : t.title;
}

function duetToast(fresh) {
  if (!fresh || !fresh.length) return null;
  if (fresh.length === 1) return { title: 'Duet needs you', body: duetAskLine(fresh[0]) };
  const names = fresh.slice(0, 3).map((t) => t.title);
  const more = fresh.length > 3 ? ` and ${fresh.length - 3} more` : '';
  return { title: `Duet needs you (${fresh.length})`, body: `${names.join(', ')}${more}` };
}

module.exports = {
  SCHEMA,
  validFeedConfig,
  applyDuetPatch,
  parseDuetFeed,
  ghArgs,
  splitHttp,
  interpretFetch,
  resolveGh,
  fetchDuetFeed,
  duetStatus,
  duetView,
  askKey,
  newDuetAsks,
  duetAskLine,
  duetToast,
};
