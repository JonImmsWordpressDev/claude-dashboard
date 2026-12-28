'use strict';
// Merges every source into one in-memory state object and notifies on change.
const fs = require('fs');
const { readLiveSessions } = require('./sessions');
const { readTasks } = require('./tasks');
const { readQuota } = require('./quota');
const { fetchOauthUsage } = require('./usage');
const { readRegistry } = require('./registry');
const { refreshHistory, activityBuckets, weekHourHeat } = require('./history');
const { scanAllTranscripts, scanFile, groupByProject, sessionTitle, sessionKind, combinedUsage, combinedDays, dailyCostSeries, weeklyBuckets, subagentSummary, usageBreakdown, dayKey, reasonText, contextSummary, toolSummary, scannerHealth } = require('./transcripts');
const { collectGitStatus } = require('./gitstatus');
const { friendlyName } = require('./names');
const { isIgnored } = require('./ignore');
const { worktreeRoot } = require('./paths');
const { sendNotification, newlyWaiting, overdueWaits, isProjectMuted, trackWaits, endOfDayDue, endOfDaySummary, localDay } = require('./notify');
const { readConfig, readPricing } = require('./config');
const { hiveRoster } = require('./hive');
const { estimateCost, planValue, costReport, budgetLevel, typicalWait, burnRate, recordCostSample, topByCost } = require('./pricing');
const { readPlan } = require('./plan');
const { readTeams, agentStatus, resolveTeam } = require('./teams');
const { WINDOWS, recordSample, forecastWindow, shouldAlert, clockLabel, durationLabel } = require('./forecast');
const { readJobs, worktreeStatus, jobAttention } = require('./jobs');
const { validFeedConfig, fetchDuetFeed, duetView, duetStatus, resolveGh, askKey, newDuetAsks, duetAskLine, duetToast } = require('./duet');

// A busy session whose transcript hasn't grown for this long may be stalled.
const QUIET_FLAG_MS = 10 * 60 * 1000;
const QUIET_NOTIFY_MS = 20 * 60 * 1000;
const SPEND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const MISSING_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
const SESSIONS_PER_PROJECT = 5;

const CADENCE = {
  active: { live: 2_000, scan: 15_000, git: 30_000, quota: 60_000, duet: 60_000 },
  idle: { live: 15_000, scan: 60_000, git: 300_000, quota: 300_000, duet: 300_000 },
};

class Collector {
  constructor() {
    this.state = { generatedAt: 0, quota: null, liveSessions: [], projects: [], errors: [] };
    this.raw = { live: [], transcriptGroups: new Map(), history: new Map(), git: new Map(), quota: null, metaBySession: new Map(), teams: [] };
    this.waitingSince = new Map(); // sessionId -> when it entered 'waiting'
    this.costSamples = new Map(); // sessionId -> [[t, usd], ...] for burn rate
    this.idleNotified = new Set(); // nagged once for the current wait
    this.listeners = new Set();
    this.events = []; // notification history for the catch-up bell, newest first
    this.clientCount = 0;
    this.timers = [];
    this.fingerprint = '';
    this.usageSamples = { session: [], week: [] };
    this.forecastAlerted = { session: null, week: null }; // resetsAt last alerted on
    this.startedAt = Date.now();
    this.endOfDaySent = null; // local day the end-of-day summary last fired
    this.raw.duet = null; // { feed, error, lastOkAt } once a Duet feed is configured
    this.duetEtag = null;
    this.duetKey = null; // the feed config the cached feed and ETag belong to
    this.prevDuetAsks = null; // ask keys seen on the last good fetch; null = none yet
    this.duetInFlight = null;
    this.duetConfig = () => readConfig().duetFeed; // swappable in tests
    this.duetFetch = fetchDuetFeed;
    this.duetSend = sendNotification;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setClientCount(n) {
    const wasIdle = this.clientCount === 0;
    this.clientCount = n;
    if (wasIdle && n > 0) this.kick(); // wake from idle cadence immediately
  }

  cadence() {
    return this.clientCount > 0 ? CADENCE.active : CADENCE.idle;
  }

  async start() {
    await Promise.all([this.refreshLive(), this.refreshQuota(), this.refreshScan()]);
    await this.refreshGit(); // needs project list from scan
    this.assemble();
    this.loop('live', () => this.refreshLive());
    this.loop('scan', () => this.refreshScan());
    this.loop('git', () => this.refreshGit());
    this.loop('quota', () => this.refreshQuota());
    // Not awaited above: a slow or unreachable GitHub never delays first paint.
    this.refreshDuet().then(() => this.assemble()).catch((e) => this.noteError('duet', e));
    this.loop('duet', () => this.refreshDuet());
  }

  loop(name, fn) {
    const tick = async () => {
      try {
        await fn();
        this.assemble();
      } catch (e) {
        this.noteError(name, e);
      }
      const t = setTimeout(tick, this.cadence()[name]);
      t.unref();
      this.timers.push(t);
    };
    const t = setTimeout(tick, this.cadence()[name]);
    t.unref();
    this.timers.push(t);
  }

  kick() {
    // On first client connect, refresh the fast-moving data right away.
    Promise.all([this.refreshLive(), this.refreshQuota()])
      .then(() => this.assemble())
      .catch(() => {});
  }

  async refreshLive() {
    const live = await readLiveSessions();
    for (const s of live) {
      const t = await readTasks(s.sessionId);
      s.currentTask = t ? t.currentTask : null;
      s.tasksSummary = t ? t.tasksSummary : null;
    }
    this.raw.live = live;
    // A session that just flipped to waiting has a transcript the scan loop
    // may not have re-read yet; refresh those few so the reason is current.
    for (const s of live) {
      if (s.status !== 'waiting') continue;
      const m = this.raw.metaBySession.get(s.sessionId);
      if (!m || !m.file) continue;
      try {
        const fresh = await scanFile(m.file, s.sessionId);
        if (fresh) this.raw.metaBySession.set(s.sessionId, { ...m, ...fresh });
      } catch { /* transcript briefly unreadable: keep the last meta */ }
    }
    this.notifyTransitions(live);
  }

  // Everything notification-worthy lands here too, muted or not — the bell
  // is how you catch up on what the toasts said while you were away.
  logEvent(kind, project, body) {
    this.events.unshift({ at: Date.now(), kind, project, body: String(body).slice(0, 200) });
    if (this.events.length > 50) this.events.length = 50;
  }

  notifyTransitions(live) {
    const next = new Map(live.map((s) => [s.sessionId, s.status]));
    const prev = this.prevLiveStatus ?? null;
    const now = Date.now();
    const cfg = readConfig();

    trackWaits(next, this.waitingSince, this.idleNotified, now);

    for (const id of newlyWaiting(prev, next)) {
      const s = live.find((x) => x.sessionId === id);
      const root = worktreeRoot(s.cwd).root;
      const body = reasonText(this.reasonFor(s));
      this.logEvent('needs you', friendlyName(root), body);
      if (isProjectMuted(root, cfg.mutedProjects)) continue;
      sendNotification({ title: `${friendlyName(root)} needs you`, body, sound: 'Glass' });
    }

    // Idle nag: one reminder per wait once it passes the threshold.
    const thresholdMs = (cfg.idleNagMinutes || 0) * 60000;
    for (const id of overdueWaits(now, this.waitingSince, thresholdMs, this.idleNotified)) {
      this.idleNotified.add(id);
      const s = live.find((x) => x.sessionId === id);
      if (!s) continue;
      const root = worktreeRoot(s.cwd).root;
      const mins = Math.floor((now - this.waitingSince.get(id)) / 60000);
      const body = `Waiting ${mins} minutes — ${reasonText(this.reasonFor(s))}`;
      this.logEvent('still waiting', friendlyName(root), body);
      if (isProjectMuted(root, cfg.mutedProjects)) continue;
      sendNotification({ title: `${friendlyName(root)} still needs you`, body, sound: 'Glass' });
    }
    this.prevLiveStatus = next;
  }

  async refreshScan() {
    const sessions = await scanAllTranscripts();
    this.raw.transcriptGroups = groupByProject(sessions);
    this.raw.metaBySession = new Map(sessions.map((m) => [m.sessionId, m]));
    // Say so once per distinct problem, not every 15s scan.
    const warnings = scannerHealth(sessions);
    const key = warnings.join('|');
    if (key !== this.scanWarningKey) {
      this.scanWarningKey = key;
      for (const w of warnings) this.noteError('scan', w);
    }
    this.raw.history = await refreshHistory();
    this.raw.teams = await readTeams();
    // Task summaries for recent sessions (readTasks caches by dir mtime).
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    for (const g of this.raw.transcriptGroups.values()) {
      for (const m of g.sessions) {
        if (m.lastActivityAt >= cutoff) {
          const t = await readTasks(m.sessionId);
          m.tasksSummary = t ? t.tasksSummary : null;
        }
      }
    }
  }

  async refreshGit() {
    const paths = this.projectPaths().filter((p) => existsDir(p));
    this.raw.git = await collectGitStatus(paths);
    // Background jobs' worktrees: work that removing the session would delete.
    const jobWt = new Map();
    for (const job of readJobs()) {
      if (job.worktreePath) jobWt.set(job.jobId, await worktreeStatus(job));
    }
    this.raw.jobWt = jobWt;
  }

  async refreshQuota() {
    // Live OAuth usage first (Keychain-authed, macOS); statusline cache as
    // the fallback for other platforms or when the toggle is off.
    this.raw.quota = (await fetchOauthUsage()) || (await readQuota());
    const q = this.raw.quota;
    if (q && !q.stale) {
      const now = Date.now();
      this.usageSamples.session = recordSample(this.usageSamples.session, q.utilization, q.resetsAt, now, WINDOWS.session.lookbackMs * 2);
      this.usageSamples.week = recordSample(this.usageSamples.week, q.weeklyUtilization, q.weeklyResetsAt, now, WINDOWS.week.lookbackMs * 2);
    }
  }

  // Claude Duet feed (opt-in). With no duetFeed in config this returns before
  // spawning anything. One fetch at a time, shared by the loop and the
  // settings "Check now" button. A fetch whose feed config changed while it
  // ran is thrown away and the new config is fetched before the shared
  // promise resolves, so a save never inherits the old feed's answer.
  refreshDuet() {
    if (!this.duetInFlight) {
      this.duetInFlight = (async () => {
        for (let i = 0; i < 3; i++) if (await this.fetchDuetOnce()) return;
      })().finally(() => { this.duetInFlight = null; });
    }
    return this.duetInFlight;
  }

  // One fetch for the current feed config. Returns false when the config
  // changed during the fetch and the result was dropped.
  async fetchDuetOnce() {
    const keyOf = () => {
      const f = validFeedConfig(this.duetConfig());
      return f ? JSON.stringify(f) : null;
    };
    const key = keyOf();
    const feedCfg = key && JSON.parse(key);
    if (key !== this.duetKey) {
      // Feed turned off, or pointed somewhere else: drop everything cached.
      this.duetKey = key;
      this.raw.duet = null;
      this.duetEtag = null;
      this.prevDuetAsks = null;
    }
    if (!feedCfg) return true;
    const prev = this.raw.duet || {};
    const r = await this.duetFetch(feedCfg, prev.feed ? this.duetEtag : null);
    if (keyOf() !== key) return false;
    if (r.kind === 'ok') {
      this.duetEtag = r.etag;
      this.raw.duet = { feed: r.feed, error: null, lastOkAt: Date.now() };
      this.notifyDuet(r.feed.tasks || []);
    } else if (r.kind === 'not-modified') {
      this.raw.duet = { ...prev, error: null, lastOkAt: Date.now() };
    } else {
      this.raw.duet = { ...prev, error: r.error }; // keep the last good feed on screen
    }
    return true;
  }

  // New Duet asks: one catch-up event each and one toast per fetch. The first
  // read after startup, or after the feed is switched or cleared
  // (prevDuetAsks reset to null above), only records what is already open,
  // so neither a restart nor a new feed replays its backlog.
  notifyDuet(tasks) {
    const fresh = newDuetAsks(this.prevDuetAsks, tasks);
    this.prevDuetAsks = new Set(tasks.filter((t) => t.state === 'ready_for_you').map(askKey));
    if (!fresh.length) return;
    for (const t of fresh) this.logEvent('duet', 'Claude Duet', duetAskLine(t));
    if (readConfig().duetNotify === false) return;
    this.duetSend({ ...duetToast(fresh), sound: 'Glass' });
  }

  duetStatus() {
    return duetStatus(this.duetConfig(), this.raw.duet, resolveGh());
  }

  // Forecast both usage windows, and notify once per window when the
  // current pace runs out before the reset.
  limitForecast() {
    const q = this.raw.quota;
    if (!q || q.stale) return null;
    const now = Date.now();
    const out = {};
    const windows = [
      ['session', q.utilization, q.resetsAt, '5-hour'],
      ['week', q.weeklyUtilization, q.weeklyResetsAt, 'weekly'],
    ];
    for (const [key, utilization, resetsAt, label] of windows) {
      const f = forecastWindow({ ...WINDOWS[key], utilization, resetsAt, samples: this.usageSamples[key], now });
      out[key] = f;
      if (!shouldAlert(f, this.forecastAlerted[key])) continue;
      this.forecastAlerted[key] = f.resetsAt;
      const when = clockLabel(f.hitAt, now);
      const early = durationLabel(f.resetsAt - f.hitAt);
      this.logEvent('forecast', `${label[0].toUpperCase()}${label.slice(1)} limit`, `At this pace you hit it ${when}, ${early} before it resets (${Math.round(f.utilization)}% now)`);
      sendNotification({
        title: `Claude ${label} limit`,
        body: `At this pace you hit your ${label} limit ${when}, ${early} before it resets. ${Math.round(f.utilization)}% used.`,
        sound: 'Basso',
      });
    }
    return out;
  }

  projectPaths() {
    const set = new Map(); // lowercase -> display path
    for (const [key, g] of this.raw.transcriptGroups) set.set(key, g.path);
    for (const [key, e] of readRegistry()) if (!set.has(key)) set.set(key, e.path);
    for (const [key, e] of this.raw.history) if (!set.has(key)) set.set(key, e.path);
    for (const s of this.raw.live) {
      const { root } = worktreeRoot(s.cwd);
      if (!set.has(root.toLowerCase())) set.set(root.toLowerCase(), root);
    }
    return [...set.values()].filter((p) => !isIgnored(p));
  }

  // sessionTitle with the user's custom names from config.json applied.
  titleOf(m) {
    return sessionTitle(m, readConfig().sessionNames);
  }

  // What a session is waiting for: the session file's own waitingFor when
  // Claude Code populates it, else the reason derived from the transcript.
  reasonFor(s) {
    if (s.waitingFor) return { kind: 'reply', text: String(s.waitingFor).slice(0, 200) };
    const m = this.raw.metaBySession.get(s.sessionId);
    return (m && m.waitingReason) || null;
  }

  // Subagents/team for a session, statuses derived so state stays stable.
  agentsFor(m, live) {
    if (!m || !m.agents) return null;
    const now = Date.now();
    return {
      team: resolveTeam(m.agents, this.raw.teams || [], m.sessionId),
      list: m.agents.map((a) => ({
        name: a.name, type: a.type, model: a.model, color: a.color,
        status: live ? agentStatus(a.lastWriteAt, now) : 'done',
      })),
    };
  }

  assemble() {
    const registry = readRegistry();
    const cfg = readConfig(); // read once, not per session
    const pricing = readPricing(); // one table per assemble, threaded into every cost
    const sessionNames = cfg.sessionNames || {};
    const sessionNotes = cfg.sessionNotes || {};
    const liveByProject = new Set(
      this.raw.live.map((s) => worktreeRoot(s.cwd).root.toLowerCase())
    );
    const liveIds = new Set(this.raw.live.map((s) => s.sessionId));

    const projects = [];
    for (const p of this.projectPaths()) {
      const key = p.toLowerCase();
      const group = this.raw.transcriptGroups.get(key);
      const hist = this.raw.history.get(key);
      const reg = registry.get(key);
      const git = this.raw.git.get(p) || null;

      const sessionMetas = group ? group.sessions : [];
      // Automated and empty sessions still count toward spend and activity;
      // they just don't take up rows in the card.
      const shown = [];
      const hidden = { automated: 0, empty: 0 };
      for (const m of sessionMetas) {
        const kind = sessionKind(m, liveIds.has(m.sessionId));
        if (kind) hidden[kind]++;
        else shown.push(m);
      }
      const lastActivityAt = Math.max(
        sessionMetas[0] ? sessionMetas[0].lastActivityAt : 0,
        hist ? hist.lastTimestamp : 0,
        reg ? reg.lastSessionModified || 0 : 0
      );

      const missing = !existsDir(p);
      if (missing && (!lastActivityAt || Date.now() - lastActivityAt > MISSING_GRACE_MS)) continue;
      if (!sessionMetas.length && !hist && !lastActivityAt) continue;

      projects.push({
        path: p,
        name: friendlyName(p),
        missing,
        lastActivityAt: lastActivityAt || null,
        isLive: liveByProject.has(key),
        git,
        spend7d: sessionMetas.reduce(
          (sum, m) =>
            Date.now() - m.lastActivityAt < SPEND_WINDOW_MS ? sum + estimateCost(combinedUsage(m), pricing) : sum,
          0
        ),
        hidden,
        sessions: shown.slice(0, SESSIONS_PER_PROJECT).map((m) => {
          const { title, source } = sessionTitle(m, sessionNames);
          return {
            sessionId: m.sessionId,
            estCost: estimateCost(combinedUsage(m), pricing),
            assumed: costReport(combinedUsage(m), pricing).assumedModels.length > 0,
            model: m.model,
            title,
            titleSource: source,
            lastPrompt: m.lastPrompt,
            awaySummary: m.awaySummary,
            awaySummaryAt: m.awaySummaryAt || null,
            tasksSummary: m.tasksSummary || null,
            note: sessionNotes[m.sessionId] || null,
            changeCount: m.changeCount || 0,
            startedAt: m.startedAt,
            lastActivityAt: m.lastActivityAt,
            worktree: m.worktree,
            resumeCommand: resumeCommand(m.cwd, m.sessionId),
          };
        }),
        activity: { days: 14, counts: activityBuckets(hist ? hist.timestamps : []) },
        stats: {
          sessionCount: sessionMetas.length,
          promptCount: hist ? hist.promptCount : 0,
          lastCost: reg && typeof reg.lastCost === 'number' ? reg.lastCost : null,
        },
      });
    }
    projects.sort((a, b) => Number(b.isLive) - Number(a.isLive) || (b.lastActivityAt || 0) - (a.lastActivityAt || 0));

    const titleBySession = new Map();
    const modelBySession = new Map();
    const subsBySession = new Map();
    const usageBySession = new Map();
    const contextBySession = new Map();
    const toolsBySession = new Map();
    const lastToolBySession = new Map();
    for (const g of this.raw.transcriptGroups.values()) {
      for (const m of g.sessions) {
        titleBySession.set(m.sessionId, sessionTitle(m, sessionNames).title);
        if (m.model) modelBySession.set(m.sessionId, m.model);
        usageBySession.set(m.sessionId, combinedUsage(m));
        contextBySession.set(m.sessionId, contextSummary(m.context));
        const ts = toolSummary(m.tools);
        toolsBySession.set(m.sessionId, ts ? { total: ts.total, errors: ts.errors } : null);
        if (m.lastTool) lastToolBySession.set(m.sessionId, m.lastTool);
        const subs = subagentSummary(m);
        if (subs) subsBySession.set(m.sessionId, subs);
      }
    }

    // Transcript freshness per session, for stuck detection.
    const activityBySession = new Map();
    for (const g of this.raw.transcriptGroups.values()) {
      for (const m of g.sessions) activityBySession.set(m.sessionId, m.lastActivityAt);
    }
    this.stuckNotified = this.stuckNotified || new Set();

    const jobs = readJobs();
    const jobBySession = new Map(jobs.map((j) => [j.sessionId, j]));

    const nagMs = (cfg.idleNagMinutes || 0) * 60000;
    const liveSessions = this.raw.live.map((s) => {
      const { root, worktree } = worktreeRoot(s.cwd);
      const job = jobBySession.get(s.sessionId) || null;
      // "Quiet" = busy but the transcript hasn't grown. Long quiet spells
      // usually mean the session is stalled (weak signal: it may just be
      // waiting on slow background work).
      let quietMin = null; // whole minutes so the state fingerprint stays stable
      if (s.status === 'busy') {
        const lastWrite = Math.max(
          activityBySession.get(s.sessionId) || 0,
          s.statusUpdatedAt || 0
        );
        if (lastWrite) {
          const q = Date.now() - lastWrite;
          if (q >= QUIET_FLAG_MS) quietMin = Math.floor(q / 60000);
          if (q >= QUIET_NOTIFY_MS && !this.stuckNotified.has(s.sessionId)) {
            this.stuckNotified.add(s.sessionId);
            this.logEvent('stuck', friendlyName(root), `Busy with no output for ${quietMin} minutes`);
            if (!isProjectMuted(root, readConfig().mutedProjects)) sendNotification({
              title: `${friendlyName(root)} may be stuck`,
              body: `Busy with no output for ${quietMin} minutes — worth a look.`,
              sound: 'Basso',
            });
          }
        }
      }
      if (quietMin === null) this.stuckNotified.delete(s.sessionId);
      // Rounded before entering state so the fingerprint only moves when a
      // displayed digit would. Null until the transcript has been scanned.
      const report = costReport(usageBySession.get(s.sessionId) || {}, pricing);
      const estCost = report.usd >= 0.005 ? Math.round(report.usd * 100) / 100 : null;
      const samples = this.costSamples.get(s.sessionId) || [];
      this.costSamples.set(s.sessionId, recordCostSample(samples, report.usd));
      return {
        quietMin,
        waitingMin: (() => {
          const since = s.status === 'waiting' ? this.waitingSince.get(s.sessionId) : null;
          if (!since || !nagMs) return null;
          const w = Date.now() - since;
          return w >= nagMs ? Math.floor(w / 60000) : null;
        })(),
        pid: s.pid,
        sessionId: s.sessionId,
        cwd: s.cwd,
        projectPath: root,
        projectName: friendlyName(root),
        isWorktree: worktree !== null,
        name: s.name,
        model: modelBySession.get(s.sessionId) || null,
        estCost,
        burnRate: burnRate(samples),
        assumed: report.assumedModels.length > 0,
        context: contextBySession.get(s.sessionId) || null,
        tools: toolsBySession.get(s.sessionId) || null,
        lastAction: lastToolBySession.get(s.sessionId) || null,
        // Background sessions go by the name Agent View shows.
        title: (job && job.name) || titleBySession.get(s.sessionId) || s.name,
        background: s.kind === 'bg' || job
          ? { jobId: job ? job.jobId : null, detail: job ? job.detail : null, state: job ? job.state : null }
          : null,
        status: s.status,
        waitingFor: s.waitingFor,
        waitingReason: s.status === 'waiting' ? this.reasonFor(s) : null,
        startedAt: s.startedAt,
        statusUpdatedAt: s.statusUpdatedAt,
        currentTask: s.currentTask,
        tasksSummary: s.tasksSummary,
        subagents: subsBySession.get(s.sessionId) || null,
        agents: this.agentsFor(this.raw.metaBySession.get(s.sessionId), true),
        resumeCommand: resumeCommand(s.cwd, s.sessionId),
      };
    });
    const stillLive = new Set(liveSessions.map((s) => s.sessionId));
    for (const id of this.costSamples.keys()) if (!stillLive.has(id)) this.costSamples.delete(id);
    const roster = hiveRoster(liveSessions);
    for (const s of liveSessions) s.hive = roster[s.sessionId];

    // Pinned sessions, newest first, resolved to display data.
    const pinnedIds = new Set(readConfig().pinnedSessions || []);
    const pinned = [];
    if (pinnedIds.size) {
      for (const g of this.raw.transcriptGroups.values()) {
        for (const m of g.sessions) {
          if (pinnedIds.has(m.sessionId)) {
            pinned.push({
              sessionId: m.sessionId,
              title: sessionTitle(m, sessionNames).title,
              projectName: friendlyName(g.path),
              model: m.model || null,
              note: sessionNotes[m.sessionId] || null,
              changeCount: m.changeCount || 0,
              lastActivityAt: m.lastActivityAt,
            });
          }
        }
      }
      pinned.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    }

    // Trailing 8 weeks of estimated cost, oldest bucket first, from per-day
    // usage so a resumed old session only counts what it spent this week.
    // Sessions untouched in the window cannot have usage in it.
    const today = new Date();
    const windowStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 55).getTime();
    const weekDays = [];
    for (const g of this.raw.transcriptGroups.values()) {
      if (isIgnored(g.path)) continue;
      for (const m of g.sessions) {
        if (m.lastActivityAt >= windowStart) weekDays.push(combinedDays(m));
      }
    }
    const weeklyCost = weeklyBuckets(dailyCostSeries(weekDays, 56, today.getTime(), pricing));

    // Weekly budget: compare the trailing-7-day estimate, alert once per
    // threshold crossing (75 / 90 / 100%), re-arm when spend drops back.
    const budgetLimit = readConfig().weeklyBudget || 0;
    const level = budgetLevel(weeklyCost[7], budgetLimit);
    if (level > (this.budgetAlerted || 0)) {
      this.budgetAlerted = level;
      this.logEvent('budget', 'Weekly budget', `${level >= 100 ? 'Over' : `${level}% of`} your $${budgetLimit} budget (≈$${weeklyCost[7].toFixed(0)})`);
      sendNotification({
        title: 'Claude weekly budget',
        body: `7-day estimated spend ≈$${weeklyCost[7].toFixed(0)} — ${level >= 100 ? 'over' : `${level}% of`} your $${budgetLimit} budget.`,
        sound: 'Basso',
      });
    } else if (level < (this.budgetAlerted || 0)) {
      this.budgetAlerted = level;
    }
    const budget = budgetLimit ? { limit: budgetLimit, spent: weeklyCost[7], level } : null;

    const forecast = this.limitForecast();
    this.endOfDayCheck(cfg, projects, liveSessions, liveIds, pricing);

    // Background jobs, live or finished, with any worktree work at risk.
    const jobWt = this.raw.jobWt || new Map();
    const jobsOut = jobs.map((j) => ({
      jobId: j.jobId,
      sessionId: j.sessionId,
      name: j.name || j.intent || j.jobId,
      state: j.state,
      detail: j.detail,
      projectName: j.cwd ? friendlyName(worktreeRoot(j.cwd).root) : null,
      updatedAt: j.updatedAt,
      live: liveIds.has(j.sessionId),
      atRisk: jobAttention(j, jobWt.get(j.jobId)),
    }));

    const next = { quota: this.raw.quota, forecast, jobs: jobsOut, plan: readPlan(), theme: readConfig().theme || 'board', liveSessions, projects, weeklyCost, budget, pinned, events: this.events.slice(0, 50), errors: this.state.errors.slice(-5), duet: duetView(this.raw.duet, Date.now()) };
    const fp = JSON.stringify(next);
    if (fp !== this.fingerprint) {
      this.fingerprint = fp;
      this.state = { generatedAt: Date.now(), ...next };
      for (const fn of this.listeners) fn(this.state);
    }
  }

  // Opt-in once-a-day summary at cfg.endOfDayDigest ("HH:MM"): today's
  // sessions and estimated cost, what still needs you, and unpushed repos.
  endOfDayCheck(cfg, projects, liveSessions, liveIds, pricing) {
    const now = Date.now();
    if (!endOfDayDue(now, cfg.endOfDayDigest, this.endOfDaySent, this.startedAt)) return;
    this.endOfDaySent = localDay(now);
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    let sessions = 0;
    const daysList = [];
    for (const g of this.raw.transcriptGroups.values()) {
      if (isIgnored(g.path)) continue;
      for (const m of g.sessions) {
        if (m.lastActivityAt < midnight.getTime()) continue;
        daysList.push(combinedDays(m));
        if (!sessionKind(m, liveIds.has(m.sessionId))) sessions++;
      }
    }
    const cost = dailyCostSeries(daysList, 1, now, pricing)[0].cost;
    const waiting = [...new Set(liveSessions.filter((s) => s.status === 'waiting').map((s) => s.projectName))];
    const unpushed = [];
    for (const p of projects) {
      const g = p.git;
      if (!g || !g.isRepo) continue;
      const changes = (g.dirty || 0) + (g.untracked || 0);
      const ahead = g.ahead || 0;
      if (changes || ahead) unpushed.push({ name: p.name, changes, ahead });
    }
    const duet = (duetView(this.raw.duet, now) || {}).needsYou || 0;
    const msg = endOfDaySummary({ sessions, cost, waiting, unpushed, duet });
    if (!msg) return;
    this.logEvent('end of day', 'Today', msg.body);
    sendNotification({ ...msg, sound: 'Glass' });
  }

  // Every session for one project, uncapped — for the detail view.
  allSessions(projectPath) {
    const g = this.raw.transcriptGroups.get(projectPath.toLowerCase());
    if (!g) return [];
    const notes = readConfig().sessionNotes || {};
    const pricing = readPricing();
    return g.sessions.map((m) => {
      const { title, source } = this.titleOf(m);
      return {
        sessionId: m.sessionId,
        title,
        titleSource: source,
        kind: sessionKind(m, this.raw.live.some((s) => s.sessionId === m.sessionId)),
        estCost: estimateCost(combinedUsage(m), pricing),
        assumed: costReport(combinedUsage(m), pricing).assumedModels.length > 0,
        awaySummary: m.awaySummary,
        note: notes[m.sessionId] || null,
        changeCount: m.changeCount || 0,
        startedAt: m.startedAt,
        lastActivityAt: m.lastActivityAt,
        worktree: m.worktree,
        resumeCommand: resumeCommand(m.cwd, m.sessionId),
      };
    });
  }

  // Distinct model ids that fell through to the fallback rate, for the
  // settings diagnostics: a non-empty list means the rate table is stale.
  unpricedModels() {
    const pricing = readPricing();
    const out = new Set();
    for (const m of this.raw.metaBySession.values()) {
      for (const id of costReport(combinedUsage(m), pricing).assumedModels) out.add(id);
    }
    return [...out].sort();
  }

  // Aggregates for the stats view: daily activity, hour histogram,
  // per-model usage, totals. Ignored projects excluded throughout.
  statsSummary() {
    const pricing = readPricing();
    const DAY = 86400000;
    const perDay = new Map();
    const hours = new Array(24).fill(0);
    const allTimestamps = [];
    let promptTotal = 0;
    const weekCut = Date.now() - 7 * 86400000;
    let weekPrompts = 0;
    const weekDayNames = new Map(); // 'Monday' -> count, last 7 days
    const weekHours = new Array(24).fill(0);
    for (const e of this.raw.history.values()) {
      if (isIgnored(e.path)) continue;
      promptTotal += e.promptCount;
      allTimestamps.push(...e.timestamps);
      for (const t of e.timestamps) {
        const d = new Date(t);
        d.setHours(0, 0, 0, 0);
        perDay.set(d.getTime(), (perDay.get(d.getTime()) || 0) + 1);
        hours[new Date(t).getHours()]++;
        if (t >= weekCut) {
          weekPrompts++;
          const name = new Date(t).toLocaleDateString(undefined, { weekday: 'long' });
          weekDayNames.set(name, (weekDayNames.get(name) || 0) + 1);
          weekHours[new Date(t).getHours()]++;
        }
      }
    }
    const days = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = 181; i >= 0; i--) {
      const t = today.getTime() - i * DAY;
      days.push({ t, c: perDay.get(t) || 0 });
    }

    const byModel = {};
    const perProject = [];
    const sessionDays = [];
    let sessionTotal = 0;
    let costTotal = 0;
    const liveIds = new Set(this.raw.live.map((s) => s.sessionId));
    const dayCut = Date.now() - 24 * 3600000;
    const timeline = [];
    const weekDayKey = dayKey(weekCut);
    let weekSessions = 0;
    let weekCost = 0;
    const weekProjects = new Map();
    const weekModels = new Set();
    const weekWaits = [0, 0, 0, 0];
    const topCandidates = [];
    let weekCacheRead = 0;
    let weekCacheAll = 0;
    for (const g of this.raw.transcriptGroups.values()) {
      if (isIgnored(g.path)) continue;
      const projModels = {};
      for (const m of g.sessions) {
        const mDays = combinedDays(m);
        sessionDays.push(mDays);
        // Automated and empty sessions count toward spend, not toward sessions.
        const real = !sessionKind(m, liveIds.has(m.sessionId));
        if (real) sessionTotal++;
        if (real && m.lastActivityAt >= dayCut) {
          timeline.push({
            project: friendlyName(g.path),
            sessionId: m.sessionId,
            title: this.titleOf(m).title,
            start: Math.max(m.startedAt || m.lastActivityAt, dayCut),
            end: m.lastActivityAt,
          });
        }
        if (m.lastActivityAt >= weekCut) {
          if (real) weekSessions++;
          if (m.waits) for (let i = 0; i < 4; i++) weekWaits[i] += m.waits[i];
          let mWeekCost = 0;
          for (const [day, byM] of Object.entries(mDays)) {
            if (day >= weekDayKey) {
              mWeekCost += estimateCost(byM, pricing);
              for (const model of Object.keys(byM)) weekModels.add(model);
              for (const u of Object.values(byM)) {
                weekCacheRead += u.cacheRead || 0;
                weekCacheAll += (u.input || 0) + (u.cacheRead || 0) + (u.cacheCreation || 0);
              }
            }
          }
          weekCost += mWeekCost;
          const pn = friendlyName(g.path);
          weekProjects.set(pn, (weekProjects.get(pn) || 0) + mWeekCost);
        }
        let mCost = 0;
        for (const [model, u] of Object.entries(combinedUsage(m))) {
          const e = byModel[model] || (byModel[model] = { tokens: 0, cost: 0 });
          const cost = estimateCost({ [model]: u }, pricing);
          e.tokens += (u.input || 0) + (u.output || 0) + (u.cacheRead || 0) + (u.cacheCreation || 0);
          e.cost += cost;
          mCost += cost;
          projModels[model] = (projModels[model] || 0) + cost;
        }
        if (real) topCandidates.push({
          sessionId: m.sessionId,
          title: this.titleOf(m).title,
          projectName: friendlyName(g.path),
          projectPath: g.path,
          model: m.model || null,
          cost: Math.round(mCost * 100) / 100,
          lastActivityAt: m.lastActivityAt,
        });
      }
      const projTotal = Object.values(projModels).reduce((a, b) => a + b, 0);
      if (projTotal >= 0.01) {
        perProject.push({ name: friendlyName(g.path), total: projTotal, models: projModels });
      }
    }
    perProject.sort((a, b) => b.total - a.total);
    for (const e of Object.values(byModel)) costTotal += e.cost;
    return {
      days,
      hours,
      heat: weekHourHeat(allTimestamps),
      costDays: dailyCostSeries(sessionDays, 90, Date.now(), pricing),
      timeline,
      week: {
        sessions: weekSessions,
        prompts: weekPrompts,
        cost: Math.round(weekCost * 100) / 100,
        projects: [...weekProjects.entries()]
          .filter(([, c]) => c >= 0.01)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([name, cost]) => ({ name, cost: Math.round(cost * 100) / 100 })),
        models: [...weekModels],
        busiestDay: [...weekDayNames.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)[0] || null,
        busiestHour: weekHours.some((c) => c) ? weekHours.indexOf(Math.max(...weekHours)) : null,
        waits: weekWaits,
        typicalWait: typicalWait(weekWaits),
        cacheHitRatio: weekCacheAll ? Math.round((weekCacheRead / weekCacheAll) * 100) / 100 : null,
        planValue: planValue(readPlan(), weekCost),
      },
      byModel,
      perProject: perProject.slice(0, 15),
      topSessions: topByCost(topCandidates, 10),
      totals: { sessions: sessionTotal, prompts: promptTotal, cost: Math.round(costTotal * 100) / 100 },
    };
  }

  // Every scanned session, summarised for the Hall of Fame.
  fameSessions() {
    const pricing = readPricing();
    const out = [];
    const liveIds = new Set(this.raw.live.map((s) => s.sessionId));
    for (const g of this.raw.transcriptGroups.values()) {
      if (isIgnored(g.path)) continue;
      for (const m of g.sessions) {
        // A one-shot claude -p run that starts as a session ends would claim its commits.
        if (sessionKind(m, liveIds.has(m.sessionId))) continue;
        const ts = toolSummary(m.tools);
        out.push({
          sessionId: m.sessionId,
          title: this.titleOf(m).title,
          projectName: friendlyName(g.path),
          projectPath: g.path,
          model: m.model || null,
          cost: Math.round(costReport(combinedUsage(m), pricing).usd * 100) / 100,
          startedAt: m.startedAt || null,
          lastActivityAt: m.lastActivityAt,
          tools: ts ? ts.total : 0,
          errors: ts ? ts.errors : 0,
          subagents: m.subagentCount || 0,
          files: m.changeCount || 0,
        });
      }
    }
    return out;
  }

  // Transcript file + title for one session, for the transcript viewer.
  findSessionFile(sessionId) {
    for (const g of this.raw.transcriptGroups.values()) {
      for (const m of g.sessions) {
        if (m.sessionId === sessionId) {
          return { file: m.file, title: this.titleOf(m).title, projectName: friendlyName(g.path), note: (readConfig().sessionNotes || {})[m.sessionId] || null, agents: this.agentsFor(m, this.raw.live.some((s) => s.sessionId === sessionId)), usage: usageBreakdown(m, readPricing()) };
        }
      }
    }
    return null;
  }

  // Real cwd for a session (worktree sessions differ from their project path).
  findSession(sessionId) {
    for (const s of this.raw.live) {
      if (s.sessionId === sessionId) return { cwd: s.cwd, live: true };
    }
    for (const g of this.raw.transcriptGroups.values()) {
      for (const m of g.sessions) {
        if (m.sessionId === sessionId) return { cwd: m.cwd, live: false };
      }
    }
    return null;
  }

  // Files a session edited, with its project root for relative display.
  sessionChanges(sessionId) {
    for (const g of this.raw.transcriptGroups.values()) {
      for (const m of g.sessions) {
        if (m.sessionId === sessionId) return { sessionId, changes: m.changes || {}, root: g.path };
      }
    }
    return null;
  }

  noteError(source, err) {
    const msg = `${source}: ${String(err && err.message ? err.message : err).slice(0, 200)}`;
    this.state.errors.push({ at: Date.now(), message: msg });
    if (this.state.errors.length > 20) this.state.errors = this.state.errors.slice(-20);
  }
}

function resumeCommand(cwd, sessionId) {
  if (process.platform === 'win32') {
    return `cd /d "${cwd}" && claude --resume ${sessionId}`;
  }
  const safe = String(cwd).replace(/'/g, `'\\''`);
  return `cd '${safe}' && claude --resume ${sessionId}`;
}

function existsDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

module.exports = { Collector };
