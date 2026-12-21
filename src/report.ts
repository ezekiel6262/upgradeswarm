import type { Check } from './checks.js';
import type { SwarmEvent } from './events.js';
import type { RunSummary } from './swarm.js';
import { TEST_FILE } from './workspace.js';

export interface UsageStats {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  byModel: Record<string, { calls: number; tokens: number }>;
}

export function usageFrom(history: SwarmEvent[]): UsageStats {
  const s: UsageStats = { calls: 0, promptTokens: 0, completionTokens: 0, byModel: {} };
  for (const e of history) {
    if (e.type !== 'llm:call') continue;
    const p = Number(e.promptTokens) || 0;
    const c = Number(e.completionTokens) || 0;
    s.calls++;
    s.promptTokens += p;
    s.completionTokens += c;
    const m = String(e.model);
    s.byModel[m] ??= { calls: 0, tokens: 0 };
    s.byModel[m].calls++;
    s.byModel[m].tokens += p + c;
  }
  return s;
}

const SEV_ORDER = ['critical', 'high', 'moderate', 'low'];
function severitySummary(adv: { severity: string }[]): string {
  if (!adv.length) return '';
  const counts = new Map<string, number>();
  for (const a of adv) counts.set(a.severity, (counts.get(a.severity) ?? 0) + 1);
  const parts = [...counts].sort((a, b) => SEV_ORDER.indexOf(a[0]) - SEV_ORDER.indexOf(b[0])).map(([s, n]) => `${n} ${s}`);
  return `🔒 ${parts.join(', ')}`;
}

/** Turn raw provider errors into one readable line. */
function tidy(s: string): string {
  return s.replace(/\{\s*"error".*$/s, '(provider error)').replace(/\n+/g, ' ').slice(0, 700);
}

const fmtMs =(ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

export function renderReport(sum: RunSummary, ctx: { repo: string; checks: Check[]; ms: number; history: SwarmEvent[] }): string {
  const { results, merge } = sum;
  const merged = new Set(merge?.merged ?? []);
  const usage = usageFrom(ctx.history);
  const clean = results.filter((r) => r.kind === 'clean').length;
  const fixed = results.filter((r) => r.kind === 'fixed').length;
  const failed = results.filter((r) => r.kind === 'failed').length;
  const advisories = results.filter((r) => merged.has(r.task.id)).flatMap((r) => r.task.advisories);
  const behaviour = results.filter((r) => merged.has(r.task.id) && r.assertionChanges?.length);
  const testEdits = results
    .filter((r) => merged.has(r.task.id) && !r.assertionChanges?.length)
    .map((r) => ({ r, files: (r.diff?.files ?? []).filter((f) => TEST_FILE.test(f)) }))
    .filter((x) => x.files.length);

  const lines: string[] = [];
  lines.push('## UpgradeSwarm report', '');
  lines.push(
    `**${merged.size} of ${results.length} upgrades landed** and verified together with \`${ctx.checks.map((c) => c.cmd).join(' && ')}\`. ` +
      `${clean} needed no code changes, ${fixed} ${fixed === 1 ? 'was' : 'were'} repaired by fix agents, ${failed} could not be done safely. ` +
      `${advisories.length} security advisor${advisories.length === 1 ? 'y' : 'ies'} resolved. Wall time ${fmtMs(ctx.ms)}.`,
    '',
  );
  lines.push('| Package | Upgrade | Type | Security | Result | Code changes | Models |', '|---|---|---|---|---|---|---|');
  for (const r of results) {
    const pk = r.task.packages.map((p) => `\`${p.name}\``).join('<br>');
    const ver = r.task.packages.map((p) => `${p.from} → ${p.to}`).join('<br>');
    const sec = severitySummary(r.task.advisories);
    let result = r.kind === 'clean' ? '✅ clean' : r.kind === 'fixed' ? `🛠️ fixed (attempt ${r.attempts})` : '❌ not landed';
    if (r.status === 'green' && !merged.has(r.task.id)) result = '⚠️ dropped at merge';
    if (merge?.resolved.includes(r.task.id)) result += ', re-resolved at merge';
    if (r.assertionChanges?.length) result += ' ⚠️ changed test expectations';
    else if ((r.diff?.files ?? []).some((f) => TEST_FILE.test(f))) result += ' · edited test setup';
    const fin = merge?.final?.[r.task.id];
    const d = fin ? fin.diff : r.diff;
    const code = d?.files.length ? `${d.files.length} file(s), +${d.added}/−${d.removed}` : '–';
    lines.push(`| ${pk} | ${ver} | ${r.task.bump} | ${sec} | ${result} | ${code} | ${r.models.join(', ') || '–'} |`);
  }
  lines.push('');
  if (advisories.length) {
    lines.push(`<details><summary>${advisories.length} resolved advisories</summary>`, '');
    for (const r of results.filter((x) => merged.has(x.task.id) && x.task.advisories.length)) {
      lines.push(`**${r.task.title}**: ${r.task.advisories.map((a) => `${a.url ? `[${a.id}](${a.url})` : a.id} ${a.severity}`).join(' · ')}`, '');
    }
    lines.push('</details>', '');
  }

  const fixedOnes = results.filter((r) => r.kind === 'fixed');
  if (fixedOnes.length) {
    lines.push('### What the agents changed', '');
    for (const r of fixedOnes) {
      const fin = merge?.final?.[r.task.id];
      const files = (fin ? fin.diff : r.diff)?.files ?? [];
      const where = files.length ? ` _(${files.join(', ')})_` : ' _(no source files changed; manifest and lockfile only)_';
      const note = fin ? ' _(re-done at merge, on top of the other upgrades)_' : '';
      lines.push(`- **${r.task.title}**: ${(fin ? fin.summary : r.summary).replace(/\n+/g, ' ')}${where}${note}`);
    }
    lines.push('');
  }
  const notLanded = results.filter((r) => r.kind === 'failed' || (r.status === 'green' && !merged.has(r.task.id)));
  if (notLanded.length) {
    lines.push('### Needs a human', '');
    for (const r of notLanded) {
      const drop = merge?.dropped.find((d) => d.taskId === r.task.id);
      lines.push(`- **${r.task.title}** (${r.task.packages.map((p) => `${p.from} → ${p.to}`).join(', ')}): ${tidy(drop?.reason ?? r.summary)}`);
    }
    lines.push('');
  }
  if (behaviour.length) {
    lines.push('### ⚠️ Review: changed test expectations', '');
    lines.push('These fixes pass, but only after the agent changed what a test expects. That usually means the new version **behaves differently**. Approve or revert each one.', '');
    for (const r of behaviour) {
      lines.push(`**${r.task.title}**`, '', '```diff', ...r.assertionChanges!.slice(0, 12).map((l) => { const [f, rest] = [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]; return `${rest.slice(0, 1)} ${rest.slice(2)}    // ${f}`; }), '```', '');
    }
  }
  if (testEdits.length) {
    lines.push('### Review: edited test files', '');
    lines.push('These fixes changed test files but no assertions (for example, test setup that used a removed API). What the tests expect is unchanged; the diff is in the patch.', '');
    for (const { r, files } of testEdits) lines.push(`- **${r.task.title}**: ${files.map((f) => `\`${f}\``).join(', ')}`);
    lines.push('');
  }
  const endpoint = String(ctx.history.find((e) => e.type === 'run:start')?.endpoint ?? '');
  const via = /fireworks\.ai/.test(endpoint) ? 'Fireworks Nexus' : endpoint.replace(/^https?:\/\//, '').split('/')[0];
  lines.push(`### Model routing (${via || 'LLM'})`, '');
  lines.push(`${usage.calls} model calls, ${(usage.promptTokens + usage.completionTokens).toLocaleString('en-US')} tokens. Upgrades that passed clean used zero tokens.`, '');
  if (usage.calls) {
    lines.push('| Model | Calls | Tokens |', '|---|---|---|');
    for (const [m, v] of Object.entries(usage.byModel).sort((a, b) => b[1].calls - a[1].calls)) lines.push(`| ${m} | ${v.calls} | ${v.tokens.toLocaleString('en-US')} |`);
    lines.push('');
  }
  lines.push('---', `_Generated by UpgradeSwarm${via === 'Fireworks Nexus' ? ' with Fireworks Nexus' : ''}._`, '');
  return lines.join('\n');
}
