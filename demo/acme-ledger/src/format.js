const chalk = require('chalk');
const format = require('date-fns/format');

function statusBadge(invoice) {
  return invoice.paid ? chalk.green('PAID') : chalk.red.bold('DUE');
}

function dueDate(invoice) {
  return format(invoice.dueAt, 'YYYY-MM-DD');
}

function line(invoice) {
  return `${invoice.id}  ${dueDate(invoice)}  ${invoice.currency} ${invoice.amount.toFixed(2)}  ${statusBadge(invoice)}`;
}

module.exports = { statusBadge, dueDate, line };
