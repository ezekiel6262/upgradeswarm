import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clip, exec } from './exec.js';

export interface Check {
  name: string;
  cmd: string;
  /** set from the baseline run, so a hung test suite fails fast instead of stalling a worker */
  timeoutMs?: number;
}

/** 5x how long the check took on the untouched project, at least 60s. */
export function adaptiveTimeout(baselineMs: number): number {
  return Math.max(60_000, Math.round(baselineMs * 5));
}

export interface CheckResult {
  name: string;
  cmd: string;
  pass: boolean;
  ms: number;
  output: string;
}

export interface ChecksOutcome {
  pass: boolean;
  results: CheckResult[];
  /** clipped output of the first failing check, ready to show a model */
  failure?: string;
}

/** Work out how this project proves it works: build, typecheck, test. */
export function detectChecks(dir: string): Check[] {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const scripts: Record<string, string> = pkg.scripts ?? {};
  const checks: Check[] = [];
  if (scripts.build) checks.push({ name: 'build', cmd: 'npm run build' });
  if (scripts.typecheck) checks.push({ name: 'typecheck', cmd: 'npm run typecheck' });
  else if (!scripts.build && existsSync(join(dir, 'tsconfig.json'))) checks.push({ name: 'typecheck', cmd: 'npx --no-install tsc --noEmit' });
  if (scripts.test && !/no test specified/.test(scripts.test)) checks.push({ name: 'test', cmd: 'npm test' });
  return checks;
}

export async function runChecks(dir: string, checks: Check[], timeoutMs = 600_000): Promise<ChecksOutcome> {
  const results: CheckResult[] = [];
  for (const c of checks) {
    const limit = c.timeoutMs ?? timeoutMs;
    const r = await exec(c.cmd, { cwd: dir, timeoutMs: limit });
    const pass = r.code === 0 && !r.timedOut;
    const hung = `\n[timed out after ${Math.round(limit / 1000)}s${c.timeoutMs ? ', 5x longer than on the untouched project' : ''}: the new version probably makes something hang]`;
    results.push({ name: c.name, cmd: c.cmd, pass, ms: r.ms, output: r.timedOut ? `${r.output}${hung}` : r.output });
    if (!pass) {
      return { pass: false, results, failure: `$ ${c.cmd}  (exit ${r.code})\n${clip(results.at(-1)!.output, 9000)}` };
    }
  }
  return { pass: true, results };
}
