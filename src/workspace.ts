import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { exec, q, type ExecResult } from './exec.js';

const SKIP = new Set(['node_modules', '.git', '.upgradeswarm']);

async function must(cmd: string, cwd: string, timeoutMs = 600_000): Promise<ExecResult> {
  const r = await exec(cmd, { cwd, timeoutMs });
  if (r.code !== 0) throw new Error(`\`${cmd}\` failed in ${cwd} (exit ${r.code}):\n${r.output.slice(-3000)}`);
  return r;
}

async function gitInit(dir: string) {
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'node_modules/\n');
}

/**
 * Copy the project into an isolated baseline workspace (never touching the original),
 * install dependencies, and commit it so every worker can diff against it.
 */
export async function prepareBase(src: string, dest: string): Promise<void> {
  mkdirSync(dest, { recursive: true });
  // Copy entry by entry: the run directory usually lives inside the project (./.upgradeswarm),
  // and copying a folder into its own subfolder is refused. Skip whatever entry holds dest.
  const holder = relative(resolve(src), resolve(dest)).split(sep)[0];
  for (const entry of readdirSync(src)) {
    if (SKIP.has(entry) || (holder && !holder.startsWith('..') && entry === holder)) continue;
    cpSync(join(src, entry), join(dest, entry), { recursive: true, filter: (p) => !SKIP.has(basename(p)) });
  }
  await must('git init -q -b upgradeswarm-base', dest);
  await gitInit(dest);
  await must('git config user.email swarm@upgradeswarm.dev && git config user.name UpgradeSwarm && git config commit.gpgsign false', dest);
  const ci = existsSync(join(dest, 'package-lock.json'));
  await must(ci ? 'npm ci --no-audit' : 'npm install --no-audit', dest, 900_000);
  await must('git add -A && git commit -q -m "baseline" --no-verify', dest);
}

/** Fast copy of the baseline (including node_modules) for one worker. */
export async function cloneWorkspace(base: string, dest: string): Promise<void> {
  await must(`cp -a --reflink=auto ${q(base)} ${q(dest)}`, '/');
}

/** Install the target versions. Falls back to --legacy-peer-deps on peer conflicts. */
export async function installVersions(dir: string, specs: string[]): Promise<{ ok: boolean; output: string; legacyPeers: boolean }> {
  const base = `npm install --no-audit ${specs.map(q).join(' ')}`;
  let r = await exec(base, { cwd: dir, timeoutMs: 600_000 });
  if (r.code === 0) return { ok: true, output: r.output, legacyPeers: false };
  if (/ERESOLVE|peer dep/i.test(r.output)) {
    r = await exec(`${base} --legacy-peer-deps`, { cwd: dir, timeoutMs: 600_000 });
    if (r.code === 0) return { ok: true, output: r.output, legacyPeers: true };
  }
  return { ok: false, output: r.output, legacyPeers: false };
}

export async function commitAll(dir: string, message: string): Promise<void> {
  await must(`git add -A && git commit -q --allow-empty --no-verify -m ${q(message)}`, dir);
}

/** Throw away uncommitted source edits (node_modules is untouched since it is git-excluded). */
export async function resetToHead(dir: string): Promise<void> {
  await must('git reset -q --hard HEAD && git clean -q -fd', dir);
}

export interface DiffInfo {
  patch: string;
  files: string[];
  added: number;
  removed: number;
}

/** Diff of source edits since HEAD, excluding manifest and lockfile (those are re-derived on merge). */
export async function sourceDiff(dir: string, against = 'HEAD'): Promise<DiffInfo> {
  await exec('git add -A -N', { cwd: dir });
  const spec = `${against} -- . ${q(':!package.json')} ${q(':!package-lock.json')}`;
  const patch = (await exec(`git diff --binary ${spec}`, { cwd: dir })).stdout;
  const stat = (await exec(`git diff --numstat ${spec}`, { cwd: dir })).stdout;
  let added = 0;
  let removed = 0;
  const files: string[] = [];
  for (const line of stat.split('\n')) {
    const [a, r, f] = line.split('\t');
    if (!f) continue;
    files.push(f);
    added += Number(a) || 0;
    removed += Number(r) || 0;
  }
  return { patch, files, added, removed };
}

export const TEST_FILE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$/;
const ASSERTION = /\b(assert|expect|should|toBe|toEqual|strictEqual|deepEqual|ok\()/;

/** Lines removed/added in test files that look like assertions: behaviour the agent changed. */
export function assertionChanges(patch: string): string[] {
  const out: string[] = [];
  let file = '';
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.replace(/^\+\+\+ (b\/)?/, '');
      continue;
    }
    if (!TEST_FILE.test(file) || line.startsWith('---')) continue;
    if ((line.startsWith('-') || line.startsWith('+')) && ASSERTION.test(line)) out.push(`${file}: ${line.slice(0, 1)} ${line.slice(1).trim()}`);
  }
  return out;
}
