export type Bump = 'patch' | 'minor' | 'major';

export function parseVersion(v: string): [number, number, number] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Classify an upgrade. In 0.x, a minor bump is treated as breaking, like npm does. */
export function bumpKind(from: string, to: string): Bump {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b) return 'major';
  if (a[0] !== b[0]) return 'major';
  if (a[0] === 0 && a[1] !== b[1]) return 'major';
  if (a[1] !== b[1]) return 'minor';
  return 'patch';
}

/** -1 if a < b, 0 if equal, 1 if a > b (release part only). */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

const RANK:Record<Bump, number> = { patch: 0, minor: 1, major: 2 };
export function bumpRank(b: Bump): number {
  return RANK[b];
}
