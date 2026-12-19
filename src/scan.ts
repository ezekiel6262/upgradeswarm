import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exec } from './exec.js';
import { bumpKind, bumpRank, compareVersions, type Bump } from './semver.js';

export interface Advisory {
  id: string;
  title: string;
  severity: string;
  url?: string;
  /** package the advisory is actually in (may be a transitive dependency) */
  via: string;
}

export interface PackageUpgrade {
  name: string;
  from: string;
  to: string;
  dev: boolean;
}

export interface UpgradeTask {
  id: string;
  title: string;
  packages: PackageUpgrade[];
  bump: Bump;
  advisories: Advisory[];
}

export interface ScanOptions {
  only?: string[];
  exclude?: string[];
  securityOnly?: boolean;
}

interface OutdatedEntry {
  current?: string;
  wanted?: string;
  latest?: string;
  type?: string;
}

function readJson(stdout: string): any {
  const start = stdout.indexOf('{');
  if (start < 0) return {};
  try {
    return JSON.parse(stdout.slice(start));
  } catch {
    return {};
  }
}

function advisoryId(url?: string, fallback?: string | number): string {
  const m = url ? /GHSA-[\w-]+/i.exec(url) : null;
  return m ? m[0] : String(fallback ?? 'advisory');
}

/** Find what to upgrade: `npm outdated` for staleness, `npm audit` for known vulnerabilities. */
export async function scan(dir: string, opts: ScanOptions = {}): Promise<UpgradeTask[]> {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const deps: Record<string, string> = pkg.dependencies ?? {};
  const devDeps: Record<string, string> = pkg.devDependencies ?? {};
  const direct = new Set([...Object.keys(deps), ...Object.keys(devDeps)]);

  const [outdatedRes, auditRes] = await Promise.all([
    exec('npm outdated --json', { cwd: dir, timeoutMs: 120_000 }),
    exec('npm audit --json', { cwd: dir, timeoutMs: 120_000 }),
  ]);
  const outdated: Record<string, OutdatedEntry> = readJson(outdatedRes.stdout);
  const audit = readJson(auditRes.stdout);

  const ups = new Map<string, PackageUpgrade>();
  for (const [name, e] of Object.entries(outdated)) {
    if (!direct.has(name) || !e.current || !e.latest || compareVersions(e.latest, e.current) <= 0) continue;
    if (e.latest === 'linked' || e.latest === 'git') continue;
    ups.set(name, { name, from: e.current, to: e.latest, dev: name in devDeps && !(name in deps) });
  }

  // Map advisories onto the direct dependency that fixes them.
  const advisories = new Map<string, Advisory[]>();
  const addAdv = (pkgName: string, a: Advisory) => {
    const list = advisories.get(pkgName) ?? [];
    if (!list.some((x) => x.id === a.id)) list.push(a);
    advisories.set(pkgName, list);
  };
  const vulns: Record<string, any> = audit.vulnerabilities ?? {};
  for (const [name, v] of Object.entries(vulns)) {
    const found: Advisory[] = [];
    for (const via of v.via ?? []) {
      if (typeof via === 'object' && via) {
        found.push({ id: advisoryId(via.url, via.source), title: via.title ?? 'Vulnerability', severity: via.severity ?? v.severity, url: via.url, via: name });
      }
    }
    if (!found.length) continue;
    let target: string | undefined;
    if (direct.has(name)) target = name;
    else if (v.fixAvailable && typeof v.fixAvailable === 'object' && direct.has(v.fixAvailable.name)) target = v.fixAvailable.name;
    if (!target) continue;
    for (const a of found) addAdv(target, a);
    if (!ups.has(target)) {
      const fix = typeof v.fixAvailable === 'object' ? v.fixAvailable.version : undefined;
      const current = installedVersion(dir, target);
      // npm audit sometimes "fixes" by going back a major version. Never downgrade.
      if (fix && current && compareVersions(fix, current) > 0) {
        ups.set(target, { name: target, from: current, to: fix, dev: target in devDeps && !(target in deps) });
      }
    }
  }

  // Group @types/foo with foo so they move together.
  const groups = new Map<string, PackageUpgrade[]>();
  for (const up of ups.values()) {
    const typesOf = up.name.startsWith('@types/') ? typesTarget(up.name) : undefined;
    const key = typesOf && ups.has(typesOf) ? typesOf : up.name;
    groups.set(key, [...(groups.get(key) ?? []), up]);
  }

  let tasks: UpgradeTask[] = [];
  for (const [key, packages] of groups) {
    const lead = packages.find((p) => p.name === key) ?? packages[0];
    const bump = packages.map((p) => bumpKind(p.from, p.to)).sort((a, b) => bumpRank(b) - bumpRank(a))[0];
    const adv = packages.flatMap((p) => advisories.get(p.name) ?? []);
    tasks.push({
      id: key.replace(/^@/, '').replace(/[^\w.-]+/g, '-'),
      title: packages.length > 1 ? `${lead.name} (+${packages.length - 1})` : lead.name,
      packages,
      bump,
      advisories: adv,
    });
  }

  if (opts.only?.length) tasks = tasks.filter((t) => t.packages.some((p) => opts.only!.includes(p.name)));
  if (opts.exclude?.length) tasks = tasks.filter((t) => !t.packages.some((p) => opts.exclude!.includes(p.name)));
  if (opts.securityOnly) tasks = tasks.filter((t) => t.advisories.length > 0);

  // Security fixes first, then riskiest (major) first so the long poles start early.
  tasks.sort((a, b) => b.advisories.length - a.advisories.length || bumpRank(b.bump) - bumpRank(a.bump) || a.id.localeCompare(b.id));
  return tasks;
}

function typesTarget(typesName: string): string {
  const bare = typesName.slice('@types/'.length);
  return bare.includes('__') ? `@${bare.replace('__', '/')}` : bare;
}

export function installedVersion(dir: string, name: string): string | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, 'node_modules', name, 'package.json'), 'utf8')).version;
  } catch {
    return undefined;
  }
}
