import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bumpKind } from '../dist/semver.js';
import { clip } from '../dist/exec.js';
import { usageFrom } from '../dist/report.js';
import { findUsages } from '../dist/agent.js';
import { detectChecks } from '../dist/checks.js';
import { Bus } from '../dist/events.js';

test('bumpKind follows npm semantics, including 0.x', () => {
  assert.equal(bumpKind('1.2.3', '1.2.9'), 'patch');
  assert.equal(bumpKind('1.2.3', '1.4.0'), 'minor');
  assert.equal(bumpKind('1.2.3', '2.0.0'), 'major');
  assert.equal(bumpKind('0.21.1', '0.27.2'), 'major');
  assert.equal(bumpKind('0.21.1', '0.21.4'), 'patch');
});

test('clip keeps head and tail of long output', () => {
  const s = 'A'.repeat(5000) + 'MIDDLE' + 'Z'.repeat(5000);
  const c = clip(s, 1000);
  assert.ok(c.length < 1100);
  assert.ok(c.startsWith('A'));
  assert.ok(c.endsWith('Z'));
  assert.ok(!c.includes('MIDDLE'));
});

test('usageFrom aggregates model routing per model', () => {
  const u = usageFrom([
    { t: 1, type: 'llm:call', model: 'a', promptTokens: 10, completionTokens: 5 },
    { t: 2, type: 'llm:call', model: 'b', promptTokens: 1, completionTokens: 1 },
    { t: 3, type: 'llm:call', model: 'a', promptTokens: 2, completionTokens: 2 },
    { t: 4, type: 'task:done' },
  ]);
  assert.equal(u.calls, 3);
  assert.deepEqual(u.byModel.a, { calls: 2, tokens: 19 });
});

test('findUsages locates imports of a package, including subpaths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uswarm-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'a.js'), "const x = require('uuid/v4');\nconst y = require('uuidx');\n");
  writeFileSync(join(dir, 'src', 'b.ts'), "import { v4 } from 'uuid';\n");
  const out = findUsages(dir, ['uuid']);
  assert.match(out, /a\.js:1/);
  assert.match(out, /b\.ts:1/);
  assert.doesNotMatch(out, /a\.js:2/);
});

test('detectChecks picks build/test and skips the npm placeholder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uswarm-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'tsc', test: 'vitest run' } }));
  assert.deepEqual(detectChecks(dir).map((c) => c.cmd), ['npm run build', 'npm test']);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.deepEqual(detectChecks(dir), []);
});

test('Bus replays history to late subscribers via history', () => {
  const bus = new Bus();
  bus.emit('a', { x: 1 });
  const seen = [];
  bus.subscribe((e) => seen.push(e.type));
  bus.emit('b');
  assert.deepEqual(bus.history.map((e) => e.type), ['a', 'b']);
  assert.deepEqual(seen, ['b']);
});
