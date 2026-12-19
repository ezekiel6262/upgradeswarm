#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Bus, type SwarmEvent } from './events.js';
import { chat, loadLlmConfig, shortModel } from './llm.js';
import { startDashboard } from './server.js';
import { runSwarm } from './swarm.js';

const HELP = `UpgradeSwarm: a swarm of AI agents that upgrades your dependencies,
fixes what breaks, and proves it with your own test suite.

Usage:
  upgradeswarm run <repo>        Upgrade everything that is outdated or vulnerable
  upgradeswarm scan <repo>       Only list what would be upgraded
  upgradeswarm replay <events>   Replay a recorded run in the dashboard
  upgradeswarm doctor            Check the connection to Fireworks Nexus

Options for run:
  -c, --concurrency <n>   parallel workers (default 4)
  -a, --attempts <n>      fix attempts per upgrade, walking USWARM_MODELS (default 2)
      --max-steps <n>     tool steps per attempt (default 30)
      --task-timeout <m>  minutes per upgrade before giving up (default 15)
      --only <a,b>        only these packages
      --exclude <a,b>     skip these packages
      --security-only     only upgrades that fix a known vulnerability
      --strict-tests      never accept a fix that edits test files
      --check <cmd>       check command (repeatable; default: build/typecheck/test scripts)
      --ui                open the live dashboard
  -p, --port <n>          dashboard port (default 4317)
      --apply             commit the result to a new branch in <repo>
      --pr                --apply, push, and open a pull request with gh
      --workdir <dir>     where runs are stored (default ./.upgradeswarm)

Environment:
  NEXUS_API_KEY / FIREWORKS_API_KEY / USWARM_API_KEY   API key
  USWARM_BASE_URL   OpenAI-compatible endpoint (default https://api.fireworks.ai/inference/v1)
  USWARM_MODELS     model ladder, comma separated (default "auto" = Nexus Auto routing)
`;

const color = (n: number) => (s: string) => (process.stdout.isTTY ? `\x1b[${n}m${s}\x1b[0m` : s);
const dim = color(2);
const green = color(32);
const red = color(31);
const cyan = color(36);
const yellow = color(33);

function logEvent(e: SwarmEvent) {
  const t = e.taskId ? cyan(String(e.taskId).padEnd(18)) : ''.padEnd(18);
  switch (e.type) {
    case 'run:start':
      console.log(`${cyan('◆ UpgradeSwarm')} run ${e.runId} · ${e.repo}\n  models: ${(e.models as string[]).join(' → ')} via ${e.endpoint}`);
      break;
    case 'phase':
      console.log(`\n${cyan('▸')} ${String(e.phase).toUpperCase()} ${dim(String(e.detail ?? ''))}`);
      break;
    case 'baseline':
      for (const c of e.checks as any[]) console.log(`  ${c.pass ? green('✓') : red('✗')} ${c.cmd} ${dim(`${c.ms}ms`)}`);
      break;
    case 'scan':
      for (const tk of e.tasks as any[])
        console.log(`  ${tk.packages.map((p: any) => `${p.name} ${dim(p.from)} → ${p.to}`).join(', ')}  ${dim(tk.bump)}${tk.advisories.length ? red(`  ${tk.advisories.length} advisory`) : ''}`);
      break;
    case 'task:update':
      if (e.status === 'fixing' && e.model) console.log(`${t} ${yellow('fix agent')} attempt ${e.attempt} ${dim(`model=${e.model}`)}`);
      break;
    case 'agent:tool':
      console.log(`${t} ${dim('·')} ${e.ok ? '' : red('!')}${e.tool} ${dim(String(e.detail ?? '').slice(0, 90))}`);
      break;
    case 'agent:checks':
      console.log(`${t} ${e.pass ? green('checks pass') : red('checks fail')}`);
      break;
    case 'llm:call':
      if (Number(e.step) === 1) console.log(`${t} ${dim(`routed to ${e.model}`)}`);
      break;
    case 'task:done':
      console.log(
        `${t} ${e.status === 'green' ? green(e.kind === 'clean' ? '✓ clean' : '✓ fixed') : red('✗ failed')} ${dim(`${(Number(e.ms) / 1000).toFixed(1)}s`)} ${e.kind === 'fixed' || e.status === 'failed' ? dim(String(e.summary).slice(0, 140)) : ''}`,
      );
      break;
    case 'merge:step':
      console.log(`  merging ${e.count} upgrades (${e.mode})`);
      break;
    case 'merge:task':
      if (!e.ok) console.log(`${t} ${yellow('dropped at merge')} ${dim(String(e.reason).slice(0, 120))}`);
      break;
    case 'warn':
      console.log(yellow(`  ! ${e.message}`));
      break;
    case 'run:error':
      console.log(red(`\n✗ ${e.message}`));
      break;
    case 'landed':
      console.log(green(`  branch ${e.branch} created`));
      break;
    case 'pr':
      console.log(green(`  pull request: ${e.url}`));
      break;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      concurrency: { type: 'string', short: 'c', default: '4' },
      attempts: { type: 'string', short: 'a', default: '2' },
      'max-steps': { type: 'string', default: '30' },
      'task-timeout': { type: 'string', default: '15' },
      only: { type: 'string' },
      exclude: { type: 'string' },
      'security-only': { type: 'boolean' },
      'strict-tests': { type: 'boolean' },
      check: { type: 'string', multiple: true },
      ui: { type: 'boolean' },
      port: { type: 'string', short: 'p', default: '4317' },
      apply: { type: 'boolean' },
      pr: { type: 'boolean' },
      workdir: { type: 'string', default: '.upgradeswarm' },
      speed: { type: 'string', default: '1' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, target] = positionals;
  if (!cmd || values.help) {
    console.log(HELP);
    return;
  }
  const llm = loadLlmConfig();
  const bus = new Bus();
  bus.subscribe(logEvent);
  const list = (s?: string) => s?.split(',').map((x) => x.trim()).filter(Boolean);

  if (cmd === 'doctor') {
    console.log(`endpoint ${llm.baseUrl}\nmodels   ${llm.models.join(', ')}\nkey      ${llm.apiKey ? 'set' : red('missing (set NEXUS_API_KEY)')}`);
    const r = await chat(llm, llm.models[0], [{ role: 'user', content: 'Reply with the single word: ready' }]);
    console.log(green(`✓ ${shortModel(r.model)} answered "${(r.message.content ?? '').trim().slice(0, 40)}" in ${r.ms}ms`));
    return;
  }

  if (cmd === 'replay') {
    if (!target || !existsSync(target)) throw new Error('usage: upgradeswarm replay <path/to/events.jsonl>');
    const events: SwarmEvent[] = readFileSync(target, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const { url } = await startDashboard(bus, Number(values.port));
    console.log(`dashboard ${url} (replaying ${events.length} events at ${values.speed}x)`);
    const speed = Math.max(0.1, Number(values.speed));
    await new Promise((r) => setTimeout(r, 3000));
    const t0 = events[0]?.t ?? 0;
    const wall = Date.now();
    for (const e of events) {
      const due = wall + (e.t - t0) / speed;
      const wait = due - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 4000)));
      bus.push({ ...e, t: Date.now() });
    }
    console.log('replay finished; dashboard stays up (Ctrl+C to exit)');
    return;
  }

  if (cmd !== 'run' && cmd !== 'scan') {
    console.log(HELP);
    process.exitCode = 1;
    return;
  }
  if (!target) throw new Error(`usage: upgradeswarm ${cmd} <repo>`);
  const repo = resolve(target);
  if (!existsSync(resolve(repo, 'package.json'))) throw new Error(`${repo} has no package.json`);
  if (cmd === 'run' && !llm.apiKey) console.log(yellow('! No API key set (NEXUS_API_KEY). Clean upgrades will work; fix agents will fail.'));

  let dashboard: { url: string } | undefined;
  if (values.ui) {
    dashboard = await startDashboard(bus, Number(values.port));
    console.log(`dashboard ${dashboard.url}`);
  }
  const summary = await runSwarm({
    repo,
    workdir: resolve(values.workdir!),
    concurrency: Number(values.concurrency),
    attempts: Number(values.attempts),
    maxSteps: Number(values['max-steps']),
    taskTimeoutMin: Number(values['task-timeout']),
    only: list(values.only),
    exclude: list(values.exclude),
    securityOnly: values['security-only'],
    strictTests: values['strict-tests'],
    checks: values.check,
    dryRun: cmd === 'scan',
    apply: values.apply || values.pr,
    pr: values.pr,
    llm,
    bus,
  });
  if (summary.reportPath) {
    console.log(`\n${readFileSync(summary.reportPath, 'utf8')}`);
    console.log(`report  ${summary.reportPath}`);
    if (summary.merge?.patchPath) console.log(`patch   ${summary.merge.patchPath}`);
    console.log(`events  ${resolve(summary.runDir, 'events.jsonl')}  (upgradeswarm replay <file> --ui)`);
  }
  if (dashboard) console.log(`\ndashboard still running at ${dashboard.url} (Ctrl+C to exit)`);
}

main().catch((err) => {
  console.error(red(`error: ${err.message}`));
  process.exit(1);
});
