const _ = require('lodash');
const jwt = require('jsonwebtoken');
const semver = require('semver');
const minimist = require('minimist');
const { newInvoiceId } = require('./ids');

function createInvoice({ customer, amount, currency = 'USD', dueAt }) {
  return { id: newInvoiceId(), customer, amount, currency, dueAt, paid: false };
}

/** Total outstanding per currency. */
function outstanding(invoices) {
  const unpaid = invoices.filter((i) => !i.paid);
  return _.mapValues(_.groupBy(unpaid, 'currency'), (list) => _.round(_.sumBy(list, 'amount'), 2));
}

function signSession(user, secret) {
  return jwt.sign({ sub: user.id, role: user.role }, secret, { algorithm: 'HS256', expiresIn: '1h' });
}

function verifySession(token, secret) {
  return jwt.verify(token, secret, { algorithms: ['HS256'] });
}

/** Clients send their version; reject anything older than 2.x. */
function clientSupported(version) {
  return semver.satisfies(version, '>=2.0.0');
}

function parseFlags(argv) {
  return minimist(argv, { boolean: ['dry-run'], default: { region: 'us' } });
}

module.exports = { createInvoice, outstanding, signSession, verifySession, clientSupported, parseFlags };
