const uuidv4 = require('uuid/v4');

/** Short, prefixed invoice id, e.g. inv_3f2a9c0d1e4b */
function newInvoiceId() {
  return 'inv_' + uuidv4().replace(/-/g, '').slice(0, 12);
}

module.exports = { newInvoiceId };
