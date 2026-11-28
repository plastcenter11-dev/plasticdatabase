'use strict';

// A rollback that cannot bring the server down.
//
// When the database connection is lost in the middle of an operation, the ROLLBACK itself fails. The routes call
// it from their error handler, so that second failure escaped the handler: Express never answered, and Node ended
// the whole program. There is nothing left to do at that point - MySQL undoes an unfinished transaction by itself
// when its connection goes, and Sequelize throws the broken connection away - so the failure is only recorded.

const { Transaction } = require('sequelize');

if (!Transaction.prototype.rollback.isSafe) {
  const rollback = Transaction.prototype.rollback;
  const safe = async function safeRollback() {
    try { await rollback.apply(this, arguments); }
    catch (err) { console.error('Rollback failed (an unfinished transaction is undone by the database itself):', err.message); }
  };
  safe.isSafe = true;
  Transaction.prototype.rollback = safe;
}
