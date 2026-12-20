import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Bus } from './events.js';
import { clip, exec } from './exec.js';
import { runChecks, type Check } from './checks.js';
import { chat, shortModel, type LlmConfig, type Message, type ToolSpec } from './llm.js';
import { installedVersion, type UpgradeTask } from './scan.js';
import { TEST_FILE } from './workspace.js';

export interface AgentResult {
  ok: boolean;
  summary: string;
  steps: number;
  models: string[];
}

export interface AgentContext {
  task: UpgradeTask;
  dir: string;
  checks: Check[];
  failure: string;
  model: string;
  attempt: number;
  maxSteps: number;
  previousNotes?: string;
  /** extra context, e.g. when resolving a conflict during merge */
  situation?: string;
  /** epoch ms after which the agent stops */
  deadline?: number;
  /** refuse to finish if any test file was edited */
  strictTests?: boolean;
  llm: LlmConfig;
  bus: Bus;
}

const fn = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolSpec => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});
const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });

export const TOOLS: ToolSpec[] = [
  fn('list_files', 'List files under a directory (relative to the repo root). node_modules is hidden unless you list inside it, e.g. "node_modules/chalk".', { path: str('directory, default "."') }),
  fn('read_file', 'Read a text file with line numbers. You may read files inside node_modules to learn the NEW API of the upgraded package (package.json, README, CHANGELOG, *.d.ts).', { path: str('file path'), start_line: int('1-based, optional'), end_line: int('inclusive, optional') }, ['path']),
  fn('search', 'Regex search across the repo, like grep -rn. Skips node_modules unless path points inside it.', { pattern: str('regex or plain text'), path: str('directory or file, default "."') }, ['pattern']),
  fn('edit_file', 'Replace one exact, unique snippet in a file. old_text must occur exactly once; include enough context.', { path: str('file path'), old_text: str('exact existing text'), new_text: str('replacement') }, ['path', 'old_text', 'new_text']),
  fn('write_file', 'Create or fully overwrite a file.', { path: str('file path'), content: str('full file content') }, ['path', 'content']),
  fn('delete_file', 'Delete a file you created (e.g. a scratch file).', { path: str('file path') }, ['path']),
  fn('run_command', 'Run a short shell command in the repo root for experiments, e.g. `node -e "console.log(Object.keys(require(\'chalk\')))"`. 60s timeout. Installing packages and network access are not allowed.', { command: str('shell command') }, ['command']),
  fn('run_checks', "Run the project's checks (build / typecheck / tests). Returns PASS, or the failure output."),
  fn('finish', 'Call once run_checks passes. Summarise what you changed and why, in 1-3 sentences.', { summary: str('summary') }, ['summary']),
  fn('give_up', 'Call if the upgrade cannot be done safely (e.g. requires a product decision).', { reason: str('why') }, ['reason']),
];

const SYSTEM = `You are a fix agent in UpgradeSwarm. You are a senior engineer upgrading a dependency in a JavaScript/TypeScript repository.

The new version is ALREADY installed. The project's checks now fail. Make the smallest correct source change so every check passes with the NEW version.

Rules:
- Never downgrade, pin back, or reinstall the dependency. Never edit dependency versions in package.json or touch package-lock.json / node_modules.
- Never delete, skip or weaken tests to make them pass. Only change a test if it calls the old API of the upgraded package itself.
- If the new version changes behaviour that a test asserts (not just its API), do not rewrite the assertion to match. Call give_up and explain the behaviour change: that is a product decision for a human.
- Use the idiomatic API of the new version. Learn it from node_modules/<package> (package.json "exports", CHANGELOG, README, .d.ts files).
- Keep the project's module style (CommonJS vs ESM) unless that is impossible.
- Work fast: read the failure, inspect the usage sites given below, edit, then run_checks. Batch several tool calls per turn when you can.
- To experiment, use run_command (e.g. node -e). Do not leave scratch or debug files in the repo.
- When run_checks passes, call finish. If it is truly impossible, call give_up.`;

function safePath(root: string, p: string | undefined): string {
  const abs = resolve(root, p || '.');
  if (abs !== root && !abs.startsWith(root + sep)) throw new Error(`path escapes the repository: ${p}`);
  return abs;
}

function isProtected(root: string, abs: string): boolean {
  const rel = relative(root, abs).split(sep);
  return rel[0] === 'node_modules' || rel[0] === '.git' || rel.at(-1) === 'package-lock.json';
}

const BLOCKED_CMD = /\b(npm|npx|yarn|pnpm|bun)\s+(i|install|add|ci|update|uninstall|remove|publish)\b|\b(curl|wget|ssh|scp|sudo|git)\b|rm\s+-[a-z]*r[a-z]*\s+[\/~]|>\s*\/(?!dev\/null)/;

/**
 * Best-effort guard for run_command: refuse commands that point outside the workspace
 * (absolute paths elsewhere, ~, $HOME, or ..). This checks the command text; it is not an OS sandbox.
 */
export function escapesWorkspace(command: string, dir: string): string | null {
  if (/(^|[\s'"=:(])~(\/|\s|$)|\$\{?HOME\b|(^|[\s'"=:(/])\.\.(\/|\s|$|['"])/.test(command)) return 'paths outside the workspace';
  for (const m of command.matchAll(/(?:^|[\s'"=:(<>|;&])(\/[^\s'";|&()<>]*)/g)) {
    const p = m[1].replace(/\/+$/, '') || '/';
    if (p === '/dev/null' || p === dir || p.startsWith(dir + '/')) continue;
    return p;
  }
  return null;
}

const TEXT_SKIP =/\.(png|jpe?g|gif|ico|woff2?|ttf|zip|gz|map|lock)$/i;

function walk(root: string, start: string, includeNodeModules: boolean, limit: number, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(start).sort();
  } catch {
    return out;
  }
  for (const name of entries) {
    if (out.length >= limit) break;
    if (name === '.git' || (!includeNodeModules && name === 'node_modules')) continue;
    const abs = join(start, name);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(root, abs, includeNodeModules, limit, out);
    else out.push(abs);
  }
  return out;
}

export function findUsages(dir: string, names: string[], max = 40): string {
  const files = walk(dir, dir, false, 5000).filter((f) => /\.(c|m)?(j|t)sx?$/.test(f));
  const pats = names.map((n) => new RegExp(`['"\`]${n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(/[^'"\`]*)?['"\`]`));
  const lines: string[] = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    text.split('\n').forEach((line, i) => {
      if (lines.length < max && pats.some((p) => p.test(line))) lines.push(`${relative(dir, f)}:${i + 1}: ${line.trim().slice(0, 200)}`);
    });
  }
  return lines.join('\n') || '(no direct imports found)';
}

function summarizeArgs(name: string, args: any): string {
  if (name === 'search') return `/${args.pattern}/ ${args.path ?? ''}`.trim();
  if (args?.path) return String(args.path);
  if (name === 'run_command') return String(args.command ?? '').slice(0, 120);
  if (name === 'finish') return String(args.summary ?? '').slice(0, 140);
  if (name === 'give_up') return String(args.reason ?? '').slice(0, 140);
  return '';
}

/**
 * Keep the conversation cheap: tool outputs older than the last few turns are shrunk to a
 * stub (the agent can always re-read). This cuts prompt tokens on long fixes by a lot,
 * which matters when Nexus is routing many agents at once.
 */
const KEEP_RECENT = 8;
const STUB_OVER = 1200;
export function compact(messages: Message[]): void {
  const cutoff = messages.length - KEEP_RECENT;
  for (let i = 2; i < cutoff; i++) {
    const m = messages[i];
    if (m.role === 'tool' && m.content.length > STUB_OVER && !m.content.startsWith('[elided]')) {
      m.content = `[elided] ${m.content.slice(0, 300)}\n... (older output removed to save tokens; re-run the tool if you need it)`;
    }
  }
}

/**
 * When an agent gives up without calling give_up, ask it (no tools) for a short handoff note,
 * so "needs a human" in the report says what changed and what a person must decide.
 */
async function diagnose(ctx: AgentContext, messages: Message[], why: string): Promise<string> {
  try {
    compact(messages);
    // Every tool call has been answered when the loop ends, so the history is valid as is.
    const res = await chat(ctx.llm, ctx.model, [
      ...messages,
      { role: 'user', content: 'Stop working. In at most 3 sentences for the engineer who takes over: what changed in the new version, why the checks still fail, and what decision or change is needed. No preamble.' },
    ]);
    ctx.bus.emit('llm:call', { taskId: ctx.task.id, attempt: ctx.attempt, step: 0, requested: res.requestedModel, model: shortModel(res.model), promptTokens: res.promptTokens, completionTokens: res.completionTokens, ms: res.ms });
    const note = (res.message.content ?? '').trim();
    return note ? `${why} ${note}` : why;
  } catch {
    return why;
  }
}

export async function runFixAgent(ctx: AgentContext): Promise<AgentResult> {
  const { task, dir, bus } = ctx;
  const names = task.packages.map((p) => p.name);
  const versions = task.packages.map((p) => `- ${p.name}: ${p.from} -> ${p.to} (${p.dev ? 'devDependency' : 'dependency'})`).join('\n');
  const adv = task.advisories.length ? `\nSecurity advisories fixed by this upgrade:\n${task.advisories.map((a) => `- [${a.severity}] ${a.id}: ${a.title}`).join('\n')}\n` : '';
  const user = `${ctx.situation ? `${ctx.situation}\n\n` : ''}Upgrade:\n${versions}\n${adv}
Checks: ${ctx.checks.map((c) => c.cmd).join(' && ')}

Where the project uses ${names.join(', ')}:
${findUsages(dir, names)}
${ctx.previousNotes ? `\nA previous attempt by another model failed. Its notes:\n${ctx.previousNotes}\n` : ''}
Current failure:
${ctx.failure}`;

  const messages: Message[] = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: user },
  ];
  const models = new Set<string>();
  let lastPass = false;
  let dirty = true;
  let nudges = 0;

  const emitTool = (tool: string, detail: string, ok = true) => bus.emit('agent:tool', { taskId: task.id, attempt: ctx.attempt, tool, detail, ok });

  const check = async () => {
    bus.emit('task:update', { taskId: task.id, status: 'checking' });
    const r = await runChecks(dir, ctx.checks);
    bus.emit('task:update', { taskId: task.id, status: 'fixing' });
    lastPass = r.pass;
    dirty = false;
    bus.emit('agent:checks', { taskId: task.id, attempt: ctx.attempt, pass: r.pass, results: r.results.map((x) => ({ name: x.name, pass: x.pass, ms: x.ms })) });
    return r;
  };

  const versionsIntact = () =>
    task.packages.every((p) => installedVersion(dir, p.name) === p.to);

  let maxTokens = ctx.llm.maxTokens;
  let truncations = 0;
  for (let step = 1; step <= ctx.maxSteps; step++) {
    if (ctx.deadline && Date.now() > ctx.deadline) {
      return { ok: false, summary: await diagnose(ctx, messages, 'Stopped at the per-upgrade time limit.'), steps: step - 1, models: [...models] };
    }
    compact(messages);
    const res = await chat(ctx.llm, ctx.model, messages, TOOLS, maxTokens);
    models.add(shortModel(res.model));
    bus.emit('llm:call', {
      taskId: task.id,
      attempt: ctx.attempt,
      step,
      requested: res.requestedModel,
      model: shortModel(res.model),
      promptTokens: res.promptTokens,
      completionTokens: res.completionTokens,
      ms: res.ms,
    });
    const msg = res.message;
    messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls });

    if (!msg.tool_calls?.length) {
      // A reply cut off at the output limit is not a decision to stop: give it more room and ask for smaller steps.
      if (res.finishReason === 'length' && truncations++ < 3) {
        maxTokens = Math.min(maxTokens * 2, 16_384);
        messages[messages.length - 1] = { role: 'assistant', content: '(reply cut off at the output limit)' };
        messages.push({ role: 'user', content: 'Your last reply hit the output limit before any tool call. Keep reasoning short and make one small edit_file change at a time.' });
        continue;
      }
      if (nudges++ >= 2) return { ok: false, summary: `Model stopped without finishing: ${(msg.content ?? '').slice(0, 300)}`, steps: step, models: [...models] };
      messages.push({ role: 'user', content: 'Continue using the tools. Call run_checks to verify, then finish (or give_up).' });
      continue;
    }

    for (const call of msg.tool_calls) {
      const name = call.function.name;
      let args: any = {};
      let out = '';
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        messages.push({ role: 'tool', tool_call_id: call.id, content: 'ERROR: arguments were not valid JSON. Retry with valid JSON.' });
        emitTool(name, 'invalid JSON args', false);
        continue;
      }
      try {
        switch (name) {
          case 'list_files': {
            const abs = safePath(dir, args.path);
            const inNm = relative(dir, abs).startsWith('node_modules');
            const files = walk(dir, abs, inNm, 300).map((f) => relative(dir, f));
            out = files.join('\n') || '(empty)';
            break;
          }
          case 'read_file': {
            const abs = safePath(dir, args.path);
            const lines = readFileSync(abs, 'utf8').split('\n');
            const s = Math.max(1, Number(args.start_line) || 1);
            const e = Math.min(lines.length, Number(args.end_line) || s + 399);
            out = lines.slice(s - 1, e).map((l, i) => `${s + i}| ${l}`).join('\n');
            if (e < lines.length) out += `\n... (${lines.length - e} more lines; use start_line)`;
            break;
          }
          case 'search': {
            const abs = safePath(dir, args.path);
            const inNm = relative(dir, abs).startsWith('node_modules');
            let re: RegExp;
            try {
              re = new RegExp(args.pattern);
            } catch {
              re = new RegExp(String(args.pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
            }
            const files = statSync(abs).isDirectory() ? walk(dir, abs, inNm, 4000) : [abs];
            const hits: string[] = [];
            for (const f of files) {
              if (hits.length >= 80) break;
              if (TEXT_SKIP.test(f)) continue;
              try {
                if (statSync(f).size > 1_000_000) continue;
                readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
                  if (hits.length < 80 && re.test(line)) hits.push(`${relative(dir, f)}:${i + 1}: ${line.trim().slice(0, 200)}`);
                });
              } catch {
                /* unreadable */
              }
            }
            out = hits.join('\n') || 'no matches';
            break;
          }
          case 'edit_file': {
            const abs = safePath(dir, args.path);
            if (isProtected(dir, abs)) throw new Error('that path is read-only (node_modules, .git, lockfile)');
            const text = readFileSync(abs, 'utf8');
            const count = text.split(args.old_text).length - 1;
            if (count !== 1) throw new Error(`old_text found ${count} times; it must match exactly once`);
            writeFileSync(abs, text.replace(args.old_text, () => args.new_text));
            dirty = true;
            out = 'OK';
            break;
          }
          case 'write_file': {
            const abs = safePath(dir, args.path);
            if (isProtected(dir, abs)) throw new Error('that path is read-only (node_modules, .git, lockfile)');
            if (!existsSync(dirname(abs))) mkdirSync(dirname(abs), { recursive: true });
            writeFileSync(abs, String(args.content));
            dirty = true;
            out = 'OK';
            break;
          }
          case 'delete_file': {
            const abs = safePath(dir, args.path);
            if (isProtected(dir, abs)) throw new Error('that path is read-only');
            rmSync(abs);
            dirty = true;
            out = 'OK';
            break;
          }
          case 'run_command': {
            const command = String(args.command ?? '');
            if (BLOCKED_CMD.test(command)) throw new Error('installing packages, network access, git and destructive commands are not allowed here');
            const outside = escapesWorkspace(command, dir);
            if (outside) throw new Error(`commands must stay inside the workspace (refused: ${outside}); use relative paths`);
            const r = await exec(command, { cwd: dir, timeoutMs: 60_000 });
            out = `exit ${r.code}${r.timedOut ? ' (timed out)' : ''}\n${clip(r.output, 6000)}`;
            break;
          }
          case 'run_checks': {
            const r = await check();
            out = r.pass ? 'PASS: all checks passed. Now call finish.' : `FAIL:\n${r.failure}`;
            break;
          }
          case 'finish': {
            if (dirty || !lastPass) {
              const r = await check();
              if (!r.pass) {
                out = `Checks are still failing, keep going:\n${r.failure}`;
                break;
              }
            }
            if (ctx.strictTests) {
              const changed = (await exec('git add -A -N && git diff --name-only HEAD', { cwd: dir })).stdout.split('\n').filter((f) => TEST_FILE.test(f));
              if (changed.length) {
                out = `Strict mode: test files may not be edited (${changed.join(', ')}). Revert them and fix the source instead, or call give_up if the new version changes behaviour the tests rely on.`;
                break;
              }
            }
            if (!versionsIntact()) {
              out = 'The upgraded package version was changed. Restore it; downgrading is not allowed.';
              break;
            }
            emitTool(name, summarizeArgs(name, args));
            return { ok: true, summary: String(args.summary ?? 'Fixed.'), steps: step, models: [...models] };
          }
          case 'give_up': {
            emitTool(name, summarizeArgs(name, args), false);
            return { ok: false, summary: String(args.reason ?? 'gave up'), steps: step, models: [...models] };
          }
          default:
            throw new Error(`unknown tool ${name}`);
        }
        emitTool(name, summarizeArgs(name, args));
      } catch (err) {
        out = `ERROR: ${(err as Error).message}`;
        emitTool(name, `${summarizeArgs(name, args)} -> ${(err as Error).message}`.slice(0, 160), false);
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: clip(out, 12_000) });
    }
  }
  return { ok: false, summary: await diagnose(ctx, messages, `Ran out of steps (${ctx.maxSteps}).`), steps: ctx.maxSteps, models: [...models] };
}
