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

const RANK: Record<Bump, number> = { patch: 0, minor: 1, major: 2 };
export function bumpRank(b: Bump): number {
  return RANK[b];
}
