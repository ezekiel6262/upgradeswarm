const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createInvoice, outstanding, signSession, verifySession, clientSupported, parseFlags } = require('../src/index');
const { newInvoiceId } = require('../src/ids');
const { statusBadge, dueDate, line } = require('../src/format');
const { parseCli } = require('../src/cli');
const { getRate, getRateAxios } = require('../src/rates');

const strip = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');

test('invoice ids are short and prefixed', () => {
  const id = newInvoiceId();
  assert.match(id, /^inv_[0-9a-f]{12}$/);
  assert.notStrictEqual(id, newInvoiceId());
});

test('outstanding totals group unpaid invoices by currency', () => {
  const inv = [
    { ...createInvoice({ customer: 'a', amount: 10.1, currency: 'USD' }) },
    { ...createInvoice({ customer: 'b', amount: 5.2, currency: 'USD' }) },
    { ...createInvoice({ customer: 'c', amount: 7, currency: 'EUR' }), paid: true },
    { ...createInvoice({ customer: 'd', amount: 3, currency: 'EUR' }) },
  ];
  assert.deepStrictEqual(outstanding(inv), { USD: 15.3, EUR: 3 });
});

test('formatting: badge, due date and invoice line', () => {
  const inv = { id: 'inv_1', amount: 42, currency: 'EUR', dueAt: new Date(2026, 0, 31), paid: false };
  assert.strictEqual(strip(statusBadge(inv)), 'DUE');
  assert.strictEqual(strip(statusBadge({ ...inv, paid: true })), 'PAID');
  assert.strictEqual(dueDate(inv), '2026-01-31');
  assert.strictEqual(strip(line(inv)), 'inv_1  2026-01-31  EUR 42.00  DUE');
});

test('cli flags', () => {
  assert.deepStrictEqual(parseCli(['node', 'acme', '--port', '8080', '--currency', 'EUR', '-v']), { port: 8080, currency: 'EUR', verbose: true });
  assert.deepStrictEqual(parseCli(['node', 'acme']), { port: 3000, currency: 'USD', verbose: false });
});

test('sessions round-trip', () => {
  const secret = 'a-long-enough-secret-for-hs256-signing!!';
  const token = signSession({ id: 'u1', role: 'admin' }, secret);
  const claims = verifySession(token, secret);
  assert.strictEqual(claims.sub, 'u1');
  assert.strictEqual(claims.role, 'admin');
  assert.throws(() => verifySession(token, 'wrong-secret-wrong-secret-wrong-secret'));
});

test('client version gate and flags', () => {
  assert.ok(clientSupported('2.3.1'));
  assert.ok(!clientSupported('1.9.9'));
  assert.deepStrictEqual(parseFlags(['--dry-run', '--region', 'eu']), { _: [], 'dry-run': true, region: 'eu' });
});

test('fx rates via node-fetch and axios', async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ rate: u.searchParams.get('to') === 'EUR' ? 0.92 : 1 }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.strictEqual(await getRate(base, 'USD', 'EUR'), 0.92);
    assert.strictEqual(await getRateAxios(base, 'USD', 'EUR'), 0.92);
  } finally {
    server.close();
  }
});
