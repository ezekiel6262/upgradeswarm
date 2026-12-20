import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runFixAgent } from './agent.js';
import { adaptiveTimeout, detectChecks, runChecks, type Check } from './checks.js';
import type { Bus } from './events.js';
import { exec, q } from './exec.js';
import { modelForAttempt, type LlmConfig } from './llm.js';
import { mergeResults, type MergeOutcome, type Refixer } from './merge.js';
import { renderReport } from './report.js';
import { scan, type UpgradeTask } from './scan.js';
import { assertionChanges, cloneWorkspace, commitAll, installVersions, prepareBase, resetToHead, sourceDiff, type DiffInfo } from './workspace.js';

export interface RunOptions {
  repo: string;
  workdir: string;
  concurrency: number;
  attempts: number;
  maxSteps: number;
  /** wall-clock limit per upgrade, in minutes */
  taskTimeoutMin?: number;
  only?: string[];
  exclude?: string[];
  securityOnly?: boolean;
  /** reject any fix that edits test files */
  strictTests?: boolean;
  checks?: string[];
  dryRun?: boolean;
  apply?: boolean;
  pr?: boolean;
  llm: LlmConfig;
  bus: Bus;
}

export type TaskStatus = 'queued' | 'installing' | 'checking' | 'fixing' | 'green' | 'failed';

export interface TaskResult {
  task: UpgradeTask;
  status: 'green' | 'failed';
  /** clean = passed with no code changes; fixed = an agent repaired it */
  kind: 'clean' | 'fixed' | 'failed';
  attempts: number;
  summary: string;
  diff?: DiffInfo;
  models: string[];
  ms: number;
  error?: string;
  legacyPeers?: boolean;
  /** assertion lines the agent changed in tests: a behaviour change a human must approve */
  assertionChanges?: string[];
}

export interface RunSummary {
  runId: string;
  runDir: string;
  results: TaskResult[];
  merge?: MergeOutcome;
  reportPath?: string;
  branch?: string;
  prUrl?: string;
}

export function newRunId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function pool<T, R>(items: T[], size: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(size, items.length)) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await worker(items[i]);
      }
    }),
  );
  return out;
}

export async function runSwarm(opts: RunOptions, runId = newRunId()): Promise<RunSummary> {
  const { bus } = opts;
  const repo = resolve(opts.repo);
  const runDir = resolve(opts.workdir, 'runs', runId);
  mkdirSync(runDir, { recursive: true });
  bus.setFile(join(runDir, 'events.jsonl'));
  const started = Date.now();
  bus.emit('run:start', {
    runId,
    repo,
    concurrency: opts.concurrency,
    attempts: opts.attempts,
    models: opts.llm.models,
    endpoint: opts.llm.baseUrl,
  });

  try {
    // 1. Baseline: isolated copy, install, prove it is green before we change anything.
    const base = join(runDir, 'base');
    bus.emit('phase', { phase: 'baseline', detail: 'Copying project and installing dependencies' });
    await prepareBase(repo, base);
    let checks: Check[] = opts.checks?.length ? opts.checks.map((cmd, i) => ({ name: `check${i + 1}`, cmd })) : detectChecks(base);
    if (!checks.length) throw new Error('No checks found. Add a "test" or "build" script, or pass --check "<cmd>".');
    const baseline = await runChecks(base, checks);
    // runChecks stops at the first failure; evaluate each check separately so we can keep the green ones.
    const perCheck = baseline.pass ? baseline.results : await Promise.all(checks.map(async (c) => (await runChecks(base, [c])).results[0]));
    const green = checks.filter((c) => perCheck.find((r) => r.cmd === c.cmd)?.pass);
    bus.emit('baseline', { checks: perCheck.map((r) => ({ name: r.name, cmd: r.cmd, pass: r.pass, ms: r.ms })) });
    if (!green.length) throw new Error('All checks fail on the untouched project, so there is no safety net. Fix the baseline first.');
    if (green.length < checks.length) bus.emit('warn', { message: `Ignoring checks that already fail before any upgrade: ${checks.filter((c) => !green.includes(c)).map((c) => c.cmd).join(', ')}` });
    checks = green.map((c) => ({ ...c, timeoutMs: adaptiveTimeout(perCheck.find((r) => r.cmd === c.cmd)?.ms ?? 60_000) }));

    // 2. Scan.
    bus.emit('phase', { phase: 'scan', detail: 'npm outdated + npm audit' });
    const tasks = await scan(base, { only: opts.only, exclude: opts.exclude, securityOnly: opts.securityOnly });
    bus.emit('scan', { tasks });
    if (opts.dryRun || !tasks.length) {
      bus.emit('run:done', { ms: Date.now() - started, results: [], dryRun: !!opts.dryRun });
      return { runId, runDir, results: [] };
    }

    // 3. Swarm: one isolated workspace per upgrade, in parallel.
    bus.emit('phase', { phase: 'swarm', detail: `${tasks.length} upgrades, ${opts.concurrency} parallel workers` });
    const results = await pool(tasks, opts.concurrency, (task) => runTask(task, base, runDir, checks, opts));

    // 4. Merge the green ones into a single integration branch, re-verified.
    bus.emit('phase', { phase: 'merge', detail: 'Combining green upgrades and re-running checks' });
    const refix: Refixer = async (task, dir, failure, notes) => {
      try {
        const r = await runFixAgent({
          task,
          dir,
          checks,
          failure,
          model: modelForAttempt(opts.llm, opts.attempts - 1),
          attempt: 0,
          maxSteps: opts.maxSteps,
          previousNotes: notes,
          situation: 'You are in the INTEGRATION branch: other dependency upgrades are already merged here. This upgrade worked on its own but breaks in combination. Make it work together with them; do not undo the other upgrades.',
          llm: opts.llm,
          bus,
        });
        return { ok: r.ok, summary: r.summary };
      } catch (err) {
        return { ok: false, summary: (err as Error).message };
      }
    };
    const merge = await mergeResults(results, base, join(runDir, 'integration'), checks, bus, refix);

    const summary: RunSummary = { runId, runDir, results, merge };
    const report = renderReport(summary, { repo, checks, ms: Date.now() - started, history: bus.history });
    summary.reportPath = join(runDir, 'REPORT.md');
    writeFileSync(summary.reportPath, report);

    // 5. Optionally land it on a branch in the user's repo and open a PR.
    if ((opts.apply || opts.pr) && merge.merged.length) {
      const landed = await landBranch(repo, merge, runId, summary.reportPath, !!opts.pr, bus);
      summary.branch = landed.branch;
      summary.prUrl = landed.prUrl;
    }

    bus.emit('run:done', {
      ms: Date.now() - started,
      reportPath: summary.reportPath,
      patchPath: merge.patchPath,
      branch: summary.branch,
      prUrl: summary.prUrl,
      merged: merge.merged,
      dropped: merge.dropped,
    });
    return summary;
  } catch (err) {
    bus.emit('run:error', { message: (err as Error).message });
    throw err;
  }
}

async function runTask(task: UpgradeTask, base: string, runDir: string, checks: Check[], opts: RunOptions): Promise<TaskResult> {
  const { bus } = opts;
  const start = Date.now();
  const deadline = start + (opts.taskTimeoutMin ?? 15) * 60_000;
  const dir = join(runDir, 'workers', task.id);
  mkdirSync(join(runDir, 'workers'), { recursive: true });
  const finish = (r: Omit<TaskResult, 'task' | 'ms'>): TaskResult => {
    const result: TaskResult = { task, ms: Date.now() - start, ...r };
    bus.emit('task:done', {
      taskId: task.id,
      status: result.status,
      kind: result.kind,
      attempts: result.attempts,
      summary: result.summary,
      files: result.diff?.files ?? [],
      assertionChanges: result.assertionChanges ?? [],
      added: result.diff?.added ?? 0,
      removed: result.diff?.removed ?? 0,
      models: result.models,
      ms: result.ms,
    });
    return result;
  };

  try {
    bus.emit('task:update', { taskId: task.id, status: 'installing' });
    await cloneWorkspace(base, dir);
    const install = await installVersions(dir, task.packages.map((p) => `${p.name}@${p.to}`));
    if (!install.ok) {
      return finish({ status: 'failed', kind: 'failed', attempts: 0, summary: 'npm could not install the new version (dependency conflict).', models: [], error: install.output.slice(-2000) });
    }
    await commitAll(dir, `upgrade ${task.packages.map((p) => `${p.name}@${p.to}`).join(' ')}`);

    bus.emit('task:update', { taskId: task.id, status: 'checking' });
    const first = await runChecks(dir, checks);
    if (first.pass) {
      return finish({ status: 'green', kind: 'clean', attempts: 0, summary: 'Passed all checks with no code changes.', models: [], legacyPeers: install.legacyPeers });
    }

    // Broken: send in the fix agents, escalating through the model ladder.
    const models = new Set<string>();
    let notes = '';
    for (let attempt = 0; attempt < opts.attempts; attempt++) {
      if (Date.now() > deadline) {
        notes = notes || 'Hit the per-upgrade time limit.';
        break;
      }
      const model = modelForAttempt(opts.llm, attempt);
      bus.emit('task:update', { taskId: task.id, status: 'fixing', attempt: attempt + 1, model });
      if (attempt > 0) await resetToHead(dir);
      let r;
      try {
        r = await runFixAgent({
          task,
          dir,
          checks,
          failure: first.failure ?? 'checks failed',
          model,
          attempt: attempt + 1,
          maxSteps: opts.maxSteps,
          previousNotes: notes || undefined,
          deadline,
          strictTests: opts.strictTests,
          llm: opts.llm,
          bus,
        });
      } catch (err) {
        r = { ok: false, summary: `Agent error: ${(err as Error).message}`, steps: 0, models: [] as string[] };
      }
      r.models.forEach((m) => models.add(m));
      if (r.ok) {
        const diff = await sourceDiff(dir);
        const changed = assertionChanges(diff.patch);
        return finish({ status: 'green', kind: 'fixed', attempts: attempt + 1, summary: r.summary, diff, models: [...models], legacyPeers: install.legacyPeers, assertionChanges: changed });
      }
      notes = r.summary;
      bus.emit('agent:attempt-failed', { taskId: task.id, attempt: attempt + 1, reason: r.summary });
    }
    return finish({ status: 'failed', kind: 'failed', attempts: opts.attempts, summary: notes || 'Could not make checks pass.', models: [...models] });
  } catch (err) {
    return finish({ status: 'failed', kind: 'failed', attempts: 0, summary: `Worker error: ${(err as Error).message.slice(0, 300)}`, models: [] });
  }
}

/** "git@github.com:o/r.git" or "https://github.com/o/r" -> "o/r" */
/** The pull request URL in gh output, or undefined: https://host/owner/repo/pull/123 only. */
export function prUrlFrom(out: string): string | undefined {
  return /https:\/\/[^\s"]+\/pull\/\d+/.exec(out)?.[0];
}

export function githubSlug(remoteUrl: string): string | undefined {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(\.git)?\/?$/.exec(remoteUrl.trim());
  return m ? `${m[1]}/${m[2]}` : undefined;
}

async function landBranch(repo: string, merge: MergeOutcome, runId: string, reportPath: string, pr: boolean, bus: Bus): Promise<{ branch?: string; prUrl?: string }> {
  if (!existsSync(join(repo, '.git'))) {
    bus.emit('warn', { message: `${repo} is not a git repository; the patch is at ${merge.patchPath}` });
    return {};
  }
  // UpgradeSwarm's own run folder may live inside the repo; it does not count as a local change.
  const status = await exec(`git status --porcelain -- . ${q(':!.upgradeswarm')}`, { cwd: repo });
  if (status.stdout.trim()) {
    bus.emit('warn', { message: 'Your working tree has uncommitted changes, so no branch was created. Apply the patch manually.' });
    return {};
  }
  const baseBranch = (await exec('git rev-parse --abbrev-ref HEAD', { cwd: repo })).stdout.trim();
  const branch = `upgradeswarm/${runId}`;
  const hasLock = existsSync(join(repo, 'package-lock.json'));
  // CI checkouts often have no git identity; commits keep UpgradeSwarm as author either way.
  const hasIdentity = (await exec('git config user.email', { cwd: repo })).stdout.trim();
  const env: Record<string, string> = hasIdentity ? {} : { GIT_COMMITTER_NAME: 'UpgradeSwarm', GIT_COMMITTER_EMAIL: 'swarm@upgradeswarm.dev' };
  const r = await exec(
    `git checkout -q -b ${q(branch)} && git am -q --3way ${hasLock ? '' : `--exclude=package-lock.json`} ${merge.mailboxes.map(q).join(' ')}`,
    { cwd: repo, env },
  );
  if (r.code !== 0) {
    await exec(`git am --abort; git checkout -q ${q(baseBranch)} && git branch -q -D ${q(branch)}`, { cwd: repo });
    bus.emit('warn', { message: `Could not apply commits to your repo: ${r.output.slice(-400)}` });
    return {};
  }
  await exec(`git checkout -q ${q(baseBranch)}`, { cwd: repo });
  bus.emit('landed', { branch });
  if (!pr) return { branch };
  const push = await exec(`git push -u origin ${q(branch)}`, { cwd: repo, timeoutMs: 120_000 });
  if (push.code !== 0) {
    bus.emit('warn', { message: `git push failed: ${push.output.slice(-300)}` });
    return { branch };
  }
  const slug = githubSlug((await exec('git remote get-url origin', { cwd: repo })).stdout);
  if (!slug) {
    bus.emit('warn', { message: `Pushed ${branch}, but origin is not a GitHub repo, so open the PR yourself.` });
    return { branch };
  }
  const title = `UpgradeSwarm: ${merge.merged.length} dependency upgrade${merge.merged.length === 1 ? '' : 's'}`;
  // REST via gh api: works with a plain GITHUB_TOKEN in Actions and needs no GraphQL.
  const prRes = await exec(
    `gh api repos/${slug}/pulls -f title=${q(title)} -f head=${q(branch)} -f base=${q(baseBranch)} -F body=@${q(reportPath)} --jq .html_url`,
    { cwd: repo, timeoutMs: 120_000 },
  );
  // Only a successful call that returns a pull request URL counts. On errors gh prints the
  // JSON error body (with a docs link) to stdout, which must not be mistaken for a PR.
  const prUrl = prRes.code === 0 ? prUrlFrom(prRes.stdout) : undefined;
  if (prUrl) bus.emit('pr', { url: prUrl });
  else bus.emit('warn', { message: `Opening the pull request failed: ${prRes.output.slice(-300)}` });
  return { branch, prUrl };
}
