#!/usr/bin/env node
'use strict';
// Claude Projects Dashboard — local-only server.
// Zero dependencies; Node >= 18.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Collector } = require('./lib/collector');
const { openSession, openNewSession, revealTarget, revealFile } = require('./lib/opener');
const { projectDetail } = require('./lib/detail');
const { sessionTranscript } = require('./lib/transcript-view');
const { searchHistory, searchTitles, searchNotes, searchTranscripts, parseSearchQuery, sessionFilterFor } = require('./lib/search');
const { readChats, saveChats, searchChats } = require('./lib/chats');
const { sessionTitle } = require('./lib/transcripts');
const { friendlyName } = require('./lib/names');
const cfg = require('./lib/config');
const { isProjectMuted } = require('./lib/notify');
const { recentCommits, linkCommitsToSessions, commitCosts } = require('./lib/gitlog');
const { hallOfFame } = require('./lib/fame');
const { createRemoteServer } = require('./lib/remote');
const { sessionChangeList, sessionFileDiff } = require('./lib/changes');
const { demoState, demoStats, demoSession, demoChanges, demoInventory, demoProject, demoFame } = require('./lib/demo');
const fameCache = new Map(); // days -> { at, data }; git log per project is too slow to run per click
const { runSelfUpdate, alreadyRunningMessage } = require('./lib/update');
const { readInventory } = require('./lib/inventory');
const { readToolset } = require('./lib/toolset');
const DEMO = process.env.CLAUDE_DASH_DEMO === '1';

const PORT = Number(process.env.CLAUDE_DASH_PORT) || 4517;
// Default loopback-only. For remote access prefer `tailscale serve` (keeps
// this binding); CLAUDE_DASH_HOST is the explicit opt-out.
const HOST = process.env.CLAUDE_DASH_HOST || '127.0.0.1';
const DEV = process.env.CLAUDE_DASH_DEV === '1';
const INDEX = path.join(__dirname, 'public', 'index.html');

const VERSION = require('./package.json').version;
const collector = new Collector();
const sseClients = new Set();

let indexCache = null;
function indexHtml() {
  if (DEV || !indexCache) indexCache = fs.readFileSync(INDEX);
  return indexCache;
}

const guard = require('./lib/guard');
// Extra names to accept in the Host header when bound off-loopback (e.g. a
// Tailscale MagicDNS name). Comma-separated.
const ALLOWED_HOSTS = guard.parseAllowedHosts(process.env.CLAUDE_DASH_ALLOWED_HOSTS);

function allowedHost(req) {
  return guard.allowedHost(req.headers.host, HOST, ALLOWED_HOSTS);
}

function sameOrigin(req) {
  return guard.sameOrigin(req.headers.origin, req.headers.host);
}

function readBody(req, res, cb) {
  let body = '';
  req.on('data', (c) => {
    body += c;
    if (body.length > 16384) req.destroy();
  });
  req.on('end', () => {
    let parsed;
    try {
      parsed = JSON.parse(body || '{}');
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"bad json"}');
      return;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"bad json"}');
      return;
    }
    Promise.resolve().then(() => cb(parsed)).catch((e) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 200) }));
      }
    });
  });
}

function json(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

const server = http.createServer((req, res) => {
  if (!allowedHost(req)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  const url = req.url.split('?')[0];

  if (url === '/' || url === '/index.html') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: 'self'; connect-src 'self'",
    });
    res.end(indexHtml());
    return;
  }

  // PWA assets, exact names only.
  if (url === '/manifest.webmanifest' || url === '/icon.svg') {
    const type = url === '/icon.svg' ? 'image/svg+xml' : 'application/manifest+json';
    fs.readFile(path.join(__dirname, 'public', url.slice(1)), (err, buf) => {
      if (err) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'max-age=86400' });
      res.end(buf);
    });
    return;
  }

  // Demo mode: canned data for every API route, static assets as normal.
  if (DEMO && url.startsWith('/api/')) {
    if (url === '/api/state') return json(res, 200, demoState());
    if (url === '/api/health') return json(res, 200, { ok: true, demo: true, version: VERSION });
    if (url === '/api/stats') return json(res, 200, demoStats());
    if (url === '/api/fame') return json(res, 200, demoFame());
    if (url === '/api/inventory') return json(res, 200, demoInventory());
    if (url === '/api/session') {
      const q = new URL(req.url, 'http://localhost').searchParams;
      return json(res, 200, demoSession(q.get('id'), q.get('after')));
    }
    if (url === '/api/session-changes') {
      const q = new URL(req.url, 'http://localhost').searchParams;
      return json(res, 200, demoChanges(q.get('id'), q.get('file')));
    }
    if (url === '/api/search') return json(res, 200, { q: '', prompts: [], titles: [], notes: [], transcripts: null });
    if (url === '/api/reveal-file') return json(res, 200, { ok: true });
    if (url === '/api/project') return json(res, 200, demoProject());
    if (url === '/api/config' && req.method === 'GET') {
      return json(res, 200, { demo: true, notifications: true, usageApi: false, weeklyBudget: 200, idleNagMinutes: 60, endOfDayDigest: '', terminals: [], resolvedTerminal: { id: 'terminal', label: 'Terminal' }, claudeApp: false, names: {}, ignores: [], themes: cfg.THEMES, version: VERSION, errors: [], pricingSource: null, unpricedModels: [], duetFeed: { repo: 'you/duet-feed', path: 'feed.json', ref: 'main' }, duetNotify: true, duet: { configured: true, repo: 'you/duet-feed', lastOkAt: Date.now(), error: null, gh: true } });
    }
    if (url === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const send = () => res.write(`data: ${JSON.stringify(demoState())}\n\n`);
      send();
      const t = setInterval(send, 5000);
      req.on('close', () => clearInterval(t));
      return;
    }
    return json(res, 200, { ok: false, error: 'not available in demo mode' });
  }

  // Bundled font files only — no traversal, extension whitelisted.
  if (url.startsWith('/fonts/')) {
    const name = path.basename(url);
    if (!/^[\w-]+\.woff2$/.test(name)) {
      res.writeHead(404);
      res.end();
      return;
    }
    fs.readFile(path.join(__dirname, 'public', 'fonts', name), (err, buf) => {
      if (err) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'max-age=86400' });
      res.end(buf);
    });
    return;
  }

  if (url === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(collector.state));
    return;
  }

  if (url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, pid: process.pid, uptime: process.uptime(), version: VERSION }));
    return;
  }

  // Manual only — the dashboard never phones home on its own. This runs
  // when the user clicks "check for updates" in settings.
  if (url === '/api/update-check') {
    fetch('https://api.github.com/repos/JonImmsWordpressDev/claude-dashboard/releases/latest', {
      headers: { 'User-Agent': 'claude-dashboard', Accept: 'application/vnd.github+json' },
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`GitHub responded ${r.status}`))))
      .then((rel) => {
        const latest = String(rel.tag_name || '').replace(/^v/, '');
        json(res, 200, {
          current: VERSION,
          latest,
          upToDate: !latest || latest === VERSION,
          url: rel.html_url || 'https://github.com/JonImmsWordpressDev/claude-dashboard/releases',
        });
      })
      .catch((e) => json(res, 502, { error: String(e.message).slice(0, 120) }));
    return;
  }

  // Manual only, no client input: updates this install in place (git pull or
  // npm -g reinstall, decided server-side from our own location). When the
  // process is service-managed, it exits after replying and launchd/systemd
  // relaunch it on the new code.
  if (url === '/api/update' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    runSelfUpdate(__dirname, VERSION).then((result) => {
      json(res, result.ok || result.manual ? 200 : 500, result);
      if (result.ok && result.willRestart) {
        setTimeout(() => {
          console.log(`self-update to ${result.version} applied — exiting so the service manager relaunches`);
          // launchd's KeepAlive=true relaunches on any exit, so macOS exits
          // clean. Linux exits 1 because units deployed before this feature
          // have Restart=on-failure and never get the updated unit file.
          process.exit(process.platform === 'darwin' ? 0 : 1);
        }, 500);
      }
    });
    return;
  }

  if (url === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: state\ndata: ${JSON.stringify(collector.state)}\n\n`);
    sseClients.add(res);
    collector.setClientCount(sseClients.size);
    req.on('close', () => {
      sseClients.delete(res);
      collector.setClientCount(sseClients.size);
    });
    return;
  }

  if (url === '/api/project') {
    // Path must be one of the known project roots — never an arbitrary path.
    const requested = new URL(req.url, 'http://localhost').searchParams.get('path') || '';
    const known = collector
      .projectPaths()
      .find((p) => p.toLowerCase() === requested.toLowerCase());
    if (!known) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"unknown project"}');
      return;
    }
    Promise.all([projectDetail(known), recentCommits(known), readInventory(collector.projectPaths())])
      .then(async ([detail, commits, inventory]) => {
        detail.sessions = collector.allSessions(known);
        const costed = commitCosts(linkCommitsToSessions(commits, detail.sessions), detail.sessions);
        detail.commits = costed.commits;
        detail.commitSummary = costed.summary;
        detail.muted = isProjectMuted(known, cfg.readConfig().mutedProjects);
        detail.toolset = await readToolset(known, inventory);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(detail));
      })
      .catch((e) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(e.message).slice(0, 200) }));
      });
    return;
  }

  if (url === '/api/stats') {
    json(res, 200, collector.statsSummary());
    return;
  }

  if (url === '/api/fame') {
    const raw = Number(new URL(req.url, 'http://localhost').searchParams.get('days'));
    const days = [7, 30, 0].includes(raw) ? raw : 30;
    const hit = fameCache.get(days);
    if (hit && Date.now() - hit.at < 60000) return json(res, 200, hit.data);
    const sessions = collector.fameSessions();
    const cut = days ? Date.now() - days * 86400000 : 0;
    const paths = [...new Set(sessions.filter((s) => s.lastActivityAt >= cut).map((s) => s.projectPath))];
    Promise.all(paths.map((p) => recentCommits(p, 1000).then((c) => [p, c])))
      .then((pairs) => {
        const data = hallOfFame(sessions, Object.fromEntries(pairs), { days });
        fameCache.set(days, { at: Date.now(), data });
        json(res, 200, data);
      })
      .catch((e) => json(res, 500, { error: String(e.message).slice(0, 200) }));
    return;
  }

  if (url === '/api/inventory') {
    readInventory(collector.projectPaths())
      .then((inv) => json(res, 200, inv))
      .catch((e) => json(res, 500, { error: String(e.message).slice(0, 200) }));
    return;
  }

  if (url === '/api/config' && req.method === 'GET') {
    json(res, 200, {
      ...cfg.readConfig(),
      themes: cfg.THEMES,
      version: VERSION,
      errors: collector.state.errors || [],
      terminals: cfg.detectTerminals(),
      resolvedTerminal: cfg.resolvedTerminal(),
      claudeApp: cfg.detectClaudeApp(),
      names: cfg.readNames(),
      ignores: cfg.readIgnores(),
      pricingSource: cfg.readPricing().source,
      unpricedModels: collector.unpricedModels(),
      remote: remote.status(cfg.readConfig()),
      duet: collector.duetStatus(),
    });
    return;
  }

  // Settings "Check now" for the Claude Duet feed. No body, no client input:
  // the feed location comes from config.json, validated in lib/duet.js.
  if (url === '/api/duet-refresh' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    collector
      .refreshDuet()
      .then(() => {
        collector.assemble();
        json(res, 200, { ok: true, duet: collector.duetStatus() });
      })
      .catch((e) => json(res, 500, { ok: false, error: String(e.message).slice(0, 200) }));
    return;
  }

  if (req.method === 'POST' && ['/api/config', '/api/names', '/api/ignore'].includes(url)) {
    if (!sameOrigin(req)) {
      json(res, 403, { ok: false, error: 'forbidden' });
      return;
    }
    readBody(req, res, (payload) => {
      try {
        if (url === '/api/config') {
          if (payload.pinSession !== undefined) {
            const id = String(payload.pinSession || '');
            if (!collector.findSessionFile(id)) return json(res, 404, { ok: false, error: 'unknown session' });
            const pinned = cfg.togglePin(id);
            collector.assemble();
            return json(res, 200, { ok: true, pinned });
          }
          if (payload.renameSession !== undefined) {
            const id = String(payload.renameSession || '');
            if (!collector.findSessionFile(id)) return json(res, 404, { ok: false, error: 'unknown session' });
            const name = cfg.setSessionName(id, String(payload.name || ''));
            collector.assemble();
            return json(res, 200, { ok: true, name, title: collector.findSessionFile(id).title });
          }
          if (payload.mutePath !== undefined) {
            const known = collector
              .projectPaths()
              .find((p) => p.toLowerCase() === String(payload.mutePath || '').toLowerCase());
            if (!known) return json(res, 404, { ok: false, error: 'unknown project' });
            cfg.setProjectMuted(known, payload.muted !== false);
          } else {
            remote.apply(cfg.updateConfig(payload));
            // A new or cleared Duet feed shows (or hides) now, not on the next tick.
            if ('duetFeed' in payload) collector.refreshDuet().then(() => collector.assemble()).catch(() => {});
          }
        } else if (url === '/api/names') {
          const known = collector
            .projectPaths()
            .find((p) => p.toLowerCase() === String(payload.path || '').toLowerCase());
          if (!known) return json(res, 404, { ok: false, error: 'unknown project' });
          cfg.setName(known, String(payload.name || ''));
        } else if (payload.remove) {
          cfg.removeIgnore(String(payload.path || ''));
        } else {
          const known = collector
            .projectPaths()
            .find((p) => p.toLowerCase() === String(payload.path || '').toLowerCase());
          if (!known) return json(res, 404, { ok: false, error: 'unknown project' });
          cfg.addIgnore(known);
        }
        collector.assemble(); // reflect the change on the next state push
        json(res, 200, { ok: true });
      } catch (e) {
        json(res, 500, { ok: false, error: String(e.message).slice(0, 200) });
      }
    });
    return;
  }

  if (url === '/api/session-note' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    readBody(req, res, (payload) => {
      const id = String(payload.id || '');
      if (!collector.findSessionFile(id)) return json(res, 404, { ok: false, error: 'unknown session' });
      const note = cfg.setSessionNote(id, String(payload.note || ''));
      collector.assemble();
      json(res, 200, { ok: true, note });
    });
    return;
  }

  // Claude.ai chats: imported once from the official export, then read-only.
  if (url === '/api/chats-import' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 100 * 1024 * 1024) req.destroy(); // exports are ~tens of MB
    });
    req.on('end', () => {
      try {
        const raw = JSON.parse(body);
        if (!Array.isArray(raw)) return json(res, 400, { ok: false, error: 'expected the conversations.json array' });
        const count = saveChats(raw);
        json(res, 200, { ok: true, count });
      } catch (e) {
        json(res, 400, { ok: false, error: String(e.message).slice(0, 200) });
      }
    });
    return;
  }

  if (url === '/api/chats') {
    return json(res, 200, readChats().map(({ messages, ...meta }) => meta));
  }

  if (url === '/api/chat') {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id') || '';
    const chat = readChats().find((c) => c.id === id);
    if (!chat) return json(res, 404, { error: 'unknown chat' });
    return json(res, 200, chat);
  }

  if (url === '/api/session') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const id = params.get('id') || '';
    const after = Math.max(0, Number(params.get('after')) || 0);
    const found = collector.findSessionFile(id);
    if (!found) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"unknown session"}');
      return;
    }
    const found2 = collector.sessionChanges(id);
    const changeCount = Object.keys((found2 && found2.changes) || {}).length;
    sessionTranscript(found.file, after)
      .then((t) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ sessionId: id, title: found.title, projectName: found.projectName, note: found.note || null, changeCount, agents: after ? undefined : (found.agents || null), usage: after ? undefined : (found.usage || null), ...t }));
      })
      .catch((e) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(e.message).slice(0, 200) }));
      });
    return;
  }

  if (url === '/api/session-changes') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const found = collector.sessionChanges(params.get('id') || '');
    if (!found) return json(res, 404, { error: 'unknown session' });
    const fileParam = params.get('file');
    let work;
    if (fileParam === null) {
      work = sessionChangeList(found);
    } else {
      const n = Number(fileParam);
      if (!Number.isInteger(n) || n < 0) return json(res, 404, { error: 'unknown file' });
      work = sessionFileDiff({
        ...found,
        n,
        from: params.has('from') ? Number(params.get('from')) : undefined,
        to: params.get('to') === null || params.get('to') === 'disk' ? 'disk' : Number(params.get('to')),
      }).then((d) => d || Promise.reject(new Error('unknown file')));
    }
    work
      .then((out) => json(res, 200, { sessionId: found.sessionId, ...out }))
      .catch((e) => json(res, e.message === 'unknown file' ? 404 : 500, { error: String(e.message).slice(0, 200) }));
    return;
  }

  if (url === '/api/search') {
    const q = (new URL(req.url, 'http://localhost').searchParams.get('q') || '').trim();
    if (q.length < 2) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end('{"error":"query too short"}');
      return;
    }
    const deep = new URL(req.url, 'http://localhost').searchParams.get('deep') === '1';
    // m:/b:/file: describe Claude Code sessions; claude.ai chats have none of that.
    const allowSession = sessionFilterFor(q, collector.raw.transcriptGroups);
    Promise.all([
      searchHistory(q, { allowSession }),
      deep ? searchTranscripts(q, collector.raw.transcriptGroups) : Promise.resolve(null),
    ])
      .then(([prompts, transcripts]) => {
        const titles = searchTitles(q, collector.raw.transcriptGroups, sessionTitle);
        const notes = searchNotes(q, collector.raw.transcriptGroups, cfg.readConfig().sessionNotes || {});
        for (const r of prompts) r.projectName = friendlyName(r.project);
        for (const r of titles) r.projectName = friendlyName(r.project);
        for (const r of notes) r.projectName = friendlyName(r.project);
        if (transcripts) for (const r of transcripts.matches) r.projectName = friendlyName(r.project);
        let chats = null;
        if (deep && !allowSession) {
          const { text, since } = parseSearchQuery(q);
          const pool = since ? readChats().filter((c) => c.updatedAt >= since) : readChats();
          chats = searchChats(text, pool);
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ q, prompts, titles, notes, transcripts, chats }));
      })
      .catch((e) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(e.message).slice(0, 200) }));
      });
    return;
  }

  if (url === '/api/open' && req.method === 'POST') {
    // Same-origin only: browsers always send Origin on cross-origin POSTs.
    if (!sameOrigin(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"forbidden"}');
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 4096) req.destroy();
    });
    req.on('end', async () => {
      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"bad json"}');
        return;
      }
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"bad json"}');
        return;
      }
      // Fresh session in a known project dir (terminal only).
      if (payload.newSession) {
        const known = collector
          .projectPaths()
          .find((p) => p.toLowerCase() === String(payload.projectPath || '').toLowerCase());
        if (!known) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end('{"ok":false,"error":"unknown project"}');
          return;
        }
        const result = await openNewSession(known);
        res.writeHead(result.ok ? 200 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
        return;
      }

      const found = collector.findSession(String(payload.sessionId || ''));
      if (!found) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"unknown session"}');
        return;
      }
      if (found.live && payload.target === 'terminal') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"session is already running"}');
        return;
      }
      const result = await openSession({
        sessionId: String(payload.sessionId),
        cwd: found.cwd,
        target: String(payload.target || ''),
      });
      res.writeHead(result.ok ? 200 : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    });
    return;
  }

  // Reveal one of three fixed settings files inside a known project in
  // the OS file manager. The client sends a project path and a key; the
  // server composes the absolute path itself and refuses anything else.
  if (url === '/api/reveal-file' && req.method === 'POST') {
    if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'forbidden' });
    readBody(req, res, async (payload) => {
      const rel = revealTarget(String(payload.which || ''));
      if (!rel) return json(res, 400, { ok: false, error: 'unknown target' });
      const known = collector
        .projectPaths()
        .find((p) => p.toLowerCase() === String(payload.path || '').toLowerCase());
      if (!known) return json(res, 404, { ok: false, error: 'unknown project' });
      const abs = path.join(known, rel);
      if (!fs.existsSync(abs)) return json(res, 404, { ok: false, error: 'no such file' });
      const result = await revealFile(abs);
      json(res, result.ok ? 200 : 500, result);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"error":"not found"}');
});

collector.onChange((state) => {
  const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
  for (const res of sseClients) res.write(payload);
});

const pingTimer = setInterval(() => {
  for (const res of sseClients) res.write(': ping\n\n');
}, 25_000);
pingTimer.unref();

// Set by bin/claude-dashboard.js (the npx / global-install path). Services
// run this file directly and never auto-open a browser.
const OPEN = process.env.CLAUDE_DASH_OPEN === '1';
const DASH_URL = `http://127.0.0.1:${PORT}`;

function openBrowser(url) {
  const { execFile } = require('child_process');
  if (process.platform === 'darwin') execFile('open', [url], () => {});
  else if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url], () => {});
  else execFile('xdg-open', [url], () => {});
}

// Phone view: opt-in second listener; never in demo mode.
const remote = createRemoteServer({
  getState: () => collector.state,
  readConfig: cfg.readConfig,
  publicDir: path.join(__dirname, 'public'),
});

(DEMO ? Promise.resolve() : collector.start()).then(() => {
  if (!DEMO) {
    remote.apply(cfg.readConfig());
    // Wi-Fi and Tailscale addresses change; follow them.
    setInterval(() => remote.apply(cfg.readConfig()), 60_000).unref();
  }
  server.listen(PORT, HOST, () => {
    console.log(`claude-dashboard listening on ${DASH_URL}${DEMO ? ' (demo mode)' : ''}`);
    if (OPEN) {
      console.log('opening it in your browser… (tip: the browser can install it as an app — Safari: File → Add to Dock; Chrome/Edge: the install icon in the address bar)');
      openBrowser(DASH_URL);
    }
  });
});

server.on('error', (err) => {
  // Someone ran npx while the dashboard is already up: just take them there.
  if (err.code === 'EADDRINUSE') {
    http.get(`${DASH_URL}/api/health`, (r) => {
      let body = '';
      r.on('data', (c) => (body += c));
      r.on('end', () => {
        let ok = false;
        let runningVersion = null;
        try {
          const h = JSON.parse(body);
          ok = h.ok === true;
          runningVersion = typeof h.version === 'string' ? h.version : null;
        } catch { /* not ours */ }
        if (ok) {
          for (const line of alreadyRunningMessage(DASH_URL, runningVersion, VERSION)) console.log(line);
          if (OPEN) openBrowser(DASH_URL);
          process.exit(0);
        } else {
          console.error(`port ${PORT} is in use by something else — set CLAUDE_DASH_PORT to pick another`);
          process.exit(1);
        }
      });
    }).on('error', () => {
      console.error(`port ${PORT} is in use by something else — set CLAUDE_DASH_PORT to pick another`);
      process.exit(1);
    });
    return;
  }
  console.error(`server error: ${err.message}`);
  process.exit(1);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
});
