'use strict';
// Git status per project via `git -C <path> status --porcelain=v2 --branch`.
// execFile arg-arrays only (paths contain spaces). Keeps last good values.
const { execFile } = require('child_process');
const fs = require('fs/promises');

const lastGood = new Map(); // projectPath -> git object

// Parent of a forward- or back-slashed path, or null at the filesystem root.
function parentDir(p) {
  const s = p.replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  const i = s.lastIndexOf('/');
  if (i < 0) return null;
  const head = s.slice(0, i);
  if (head === '') return s === '/' ? null : '/';
  if (/^[A-Za-z]:$/.test(head)) return s === head + '/' ? null : head + '/';
  return head;
}

// Nearest directory at or above start that holds a .git, so a project in a
// repo subdirectory still gets git status. exists may be sync or async.
async function findGitDir(start, exists) {
  for (let dir = start; dir; dir = parentDir(dir)) {
    const sep = /[\\/]$/.test(dir) ? '' : '/';
    if (await exists(dir + sep + '.git')) return dir;
  }
  return null;
}

async function pathExists(p) {
  try {
    // .git is a dir in normal repos, a FILE in worktrees.
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

async function isGitRepo(projectPath) {
  return (await findGitDir(projectPath, pathExists)) !== null;
}

// --no-optional-locks: a plain `status` refreshes the index and takes
// index.lock, which can make the user's own commit or checkout fail.
function statusArgs(path) {
  return ['--no-optional-locks', '-C', path, 'status', '--porcelain=v2', '--branch'];
}

function runGitStatus(projectPath) {
  return new Promise((resolve) => {
    execFile(
      'git',
      statusArgs(projectPath),
      { timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          const prev = lastGood.get(projectPath);
          resolve(prev ? { ...prev, error: shortErr(err) } : { isRepo: true, error: shortErr(err) });
          return;
        }
        const git = parsePorcelainV2(stdout);
        lastGood.set(projectPath, git);
        resolve(git);
      }
    );
  });
}

function parsePorcelainV2(text) {
  const git = { isRepo: true, branch: null, dirty: 0, untracked: 0, ahead: null, behind: null, error: null };
  for (const line of text.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const h = line.slice('# branch.head '.length).trim();
      git.branch = h === '(detached)' ? '(detached)' : h;
    } else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/);
      if (m) {
        git.ahead = Number(m[1]);
        git.behind = Number(m[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ') || line.startsWith('u ')) {
      git.dirty++;
    } else if (line.startsWith('? ')) {
      git.untracked++;
    }
  }
  return git;
}

function shortErr(err) {
  const msg = String(err.message || err).split('\n')[0];
  return msg.slice(0, 120);
}

// Pooled: at most 3 concurrent git processes.
async function collectGitStatus(projectPaths) {
  const results = new Map();
  const queue = [...projectPaths];
  const workers = Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const p = queue.shift();
      if (!(await isGitRepo(p))) {
        results.set(p, { isRepo: false });
        continue;
      }
      results.set(p, await runGitStatus(p));
    }
  });
  await Promise.all(workers);
  return results;
}

module.exports = { collectGitStatus, parsePorcelainV2, statusArgs, findGitDir, parentDir };
