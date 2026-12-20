import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bumpKind, compareVersions } from '../dist/semver.js';
import { clip } from '../dist/exec.js';
import { usageFrom } from '../dist/report.js';
import { findUsages } from '../dist/agent.js';
import { adaptiveTimeout, detectChecks } from '../dist/checks.js';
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

test('compareVersions orders releases, used to refuse downgrades', () => {
  assert.equal(compareVersions('10.1.3', '12.0.0'), -1);
  assert.equal(compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
});

test('githubSlug parses ssh and https remotes', async () => {
  const { githubSlug } = await import('../dist/swarm.js');
  assert.equal(githubSlug('git@github.com:acme/api.git'), 'acme/api');
  assert.equal(githubSlug('https://github.com/acme/api\n'), 'acme/api');
  assert.equal(githubSlug('https://gitlab.com/acme/api'), undefined);
});

test('assertionChanges surfaces changed test expectations only', async () => {
  const { assertionChanges } = await import('../dist/workspace.js');
  const patch = [
    '--- a/lib/request.js', '+++ b/lib/request.js', '-  assert(x)', '+  assert(y)',
    '--- a/tests/unit/charset.test.js', '+++ b/tests/unit/charset.test.js',
    "-      assert.strictEqual(req.charset, '')", "+      assert.strictEqual(req.charset, 'utf-8')", '+  const unrelated = 1',
  ].join('\n');
  const out = assertionChanges(patch);
  assert.equal(out.length, 2);
  assert.match(out[0], /^tests\/unit\/charset\.test\.js: - assert\.strictEqual/);
});

test('check timeouts adapt to the baseline run', () => {
  assert.equal(adaptiveTimeout(200), 60_000);
  assert.equal(adaptiveTimeout(30_000), 150_000);
});

test('escapesWorkspace refuses paths outside the workspace', async () => {
  const { escapesWorkspace } = await import('../dist/agent.js');
  const d = '/work/ws';
  assert.equal(escapesWorkspace('cat node_modules/x/package.json', d), null);
  assert.equal(escapesWorkspace('npm test 2>/dev/null | head', d), null);
  assert.equal(escapesWorkspace(`cat ${d}/lib/a.js`, d), null);
  assert.equal(escapesWorkspace("sed -n '1,20p' lib/a.js", d), null);
  assert.equal(escapesWorkspace('node -e "console.log(1/2)"', d), null);
  assert.ok(escapesWorkspace('find / -name package.json', d));
  assert.ok(escapesWorkspace('cat /tmp/other/REPORT.md', d));
  assert.ok(escapesWorkspace('cd /tmp && node -e 1', d));
  assert.ok(escapesWorkspace('ls ~/.npm', d));
  assert.ok(escapesWorkspace('cat ../secret', d));
  assert.ok(escapesWorkspace('ls $HOME', d));
  assert.ok(escapesWorkspace('cat /work/ws2/x', d));
});

test('prepareBase copies a project into a run dir inside itself', async () => {
  const { prepareBase } = await import('../dist/workspace.js');
  const { existsSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'uswarm-nest-'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'nest', version: '1.0.0' }));
  mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src', 'a.js'), 'module.exports = 1;\n');
  mkdirSync(join(root, 'scratch'));
  const dest = join(root, 'scratch', 'runs', 'r1', 'base');
  await prepareBase(root, dest);
  assert.ok(existsSync(join(dest, 'src', 'a.js')));
  assert.ok(!existsSync(join(dest, 'scratch')));
});

test('prUrlFrom only accepts pull request URLs', async () => {
  const { prUrlFrom } = await import('../dist/swarm.js');
  assert.equal(prUrlFrom('https://github.com/o/r/pull/12\n'), 'https://github.com/o/r/pull/12');
  assert.equal(prUrlFrom('{"message":"Validation Failed","documentation_url":"https://docs.github.com/rest/pulls/pulls#create-a-pull-request","status":"422"}'), undefined);
  assert.equal(prUrlFrom('{"message":"GitHub Actions is not permitted to create or approve pull requests.","documentation_url":"https://docs.github.com/rest/pulls/pulls"}'), undefined);
});
