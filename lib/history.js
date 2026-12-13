'use strict';
// Incremental reader for ~/.claude/history.jsonl (append-only prompt log).
// Keeps per-project timestamps (90 days) + total counts in memory.
const fs = require('fs/promises');
const path = require('path');
const { CLAUDE_DIR, worktreeRoot } = require('./paths');

const HISTORY_FILE = path.join(CLAUDE_DIR, 'history.jsonl');
const KEEP_MS = 400 * 24 * 60 * 60 * 1000; // enough for a year-ish heatmap

const state = {
  offset: 0,
  // lowercaseProjectPath -> { timestamps: number[], promptCount, lastPrompt, lastTimestamp }
  byProject: new Map(),
};

async function refreshHistory() {
  let st;
  try {
    st = await fs.stat(HISTORY_FILE);
  } catch {
    return state.byProject;
  }
  if (st.size < state.offset) {
    // truncated/rotated: start over
    state.offset = 0;
    state.byProject.clear();
  }
  if (st.size === state.offset) return state.byProject;

  const fh = await fs.open(HISTORY_FILE, 'r');
  try {
    const len = st.size - state.offset;
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, state.offset);
    const { lines, consumed } = completeLines(buf);
    state.offset += consumed;
    for (const line of lines) {
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (!rec.project || !rec.timestamp) continue;
      const { root } = worktreeRoot(rec.project);
      const key = root.toLowerCase();
      let e = state.byProject.get(key);
      if (!e) {
        e = { path: root, timestamps: [], promptCount: 0, lastPrompt: null, lastTimestamp: 0 };
        state.byProject.set(key, e);
      }
      e.promptCount++;
      if (rec.timestamp >= e.lastTimestamp) {
        e.lastTimestamp = rec.timestamp;
        e.lastPrompt = typeof rec.display === 'string' ? rec.display.slice(0, 200) : null;
      }
      if (Date.now() - rec.timestamp < KEEP_MS) e.timestamps.push(rec.timestamp);
    }
  } finally {
    await fh.close();
  }
  // prune old timestamps occasionally
  const cutoff = Date.now() - KEEP_MS;
  for (const e of state.byProject.values()) {
    if (e.timestamps.length && e.timestamps[0] < cutoff) {
      e.timestamps = e.timestamps.filter((t) => t >= cutoff);
    }
  }
  return state.byProject;
}

// Decodes only up to the last newline byte, so a line still being appended
// (possibly cut inside a multi-byte character) is re-read whole next poll.
function completeLines(buf) {
  const lastNl = buf.lastIndexOf(0x0a);
  if (lastNl === -1) return { lines: [], consumed: 0 };
  return { lines: buf.subarray(0, lastNl).toString('utf8').split('\n'), consumed: lastNl + 1 };
}

// Daily prompt counts for the last `days` local days, oldest -> newest.
// Day boundaries are local midnights stepped by calendar date, so the 23h and
// 25h days around a DST change still map to one slot each.
function activityBuckets(timestamps, days = 14, now = Date.now()) {
  const counts = new Array(days).fill(0);
  const starts = []; // starts[k] = local midnight that begins the day k days ago
  const d = new Date(now);
  for (let k = 0; k < days; k++) {
    d.setHours(0, 0, 0, 0);
    starts.push(d.getTime());
    d.setDate(d.getDate() - 1);
  }
  for (const t of timestamps) {
    for (let k = 0; k < days; k++) {
      if (t >= starts[k]) { counts[days - 1 - k]++; break; }
    }
  }
  return counts;
}

// 7×24 grid of prompt counts by [dayOfWeek][hour], Sunday-first, local time.
function weekHourHeat(timestamps) {
  const heat = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const t of timestamps) {
    const d = new Date(t);
    heat[d.getDay()][d.getHours()]++;
  }
  return heat;
}

module.exports = { refreshHistory, completeLines, activityBuckets, weekHourHeat };
