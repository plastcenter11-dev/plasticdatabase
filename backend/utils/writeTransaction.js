'use strict';

// The transaction of a save. Saves take turns: only one runs at a time, in the order they arrived.
//
// Why: two saves running together lock the same stock, item, customer and number-counter rows in different orders
// (posting a delivery note, an invoice, a receipt, a transfer ...). Each then waits for the other and the database
// throws one of them out ("deadlock"), which the user saw as "database error". With 25-50 users it happened now
// and then, and with everyone posting for the same customers, to nearly half of the saves. A save takes a fraction
// of a second, so waiting for the one before it is not noticeable. Reading screens never waits.
//
// The queue is in the server's memory, before any database connection is taken, so waiting saves hold nothing.
// (The program runs as one server process.)

const sequelize = require('../config/database');

const BUSY = 'البرنامج مشغول بحفظ حركات أخرى، حاول مرة أخرى';

function createQueue({ maxWaitMs = 30000, maxHoldMs = 60000 } = {}) {
  let busy = false;
  const waiting = [];

  // resolves with release() when it is this caller's turn
  return function takeTurn() {
    return new Promise((resolve, reject) => {
      const start = () => {
        busy = true;
        let released = false;
        // a save that never ends must not stop all the others for ever
        const watchdog = setTimeout(() => { console.error('A save held its turn for too long; the next one goes ahead'); release(); }, maxHoldMs);
        watchdog.unref?.();
        function release() {
          if (released) return;
          released = true;
          clearTimeout(watchdog);
          const next = waiting.shift();
          if (next) next(); else busy = false;
        }
        resolve(release);
      };
      if (!busy) return start();
      const go = () => { clearTimeout(timer); start(); };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(go), 1);
        reject(Object.assign(new Error(BUSY), { status: 503, userMessage: true }));
      }, maxWaitMs);
      waiting.push(go);
    });
  };
}

const takeTurn = createQueue();

// like sequelize.transaction(); the turn ends with its commit() or rollback()
async function writeTransaction() {
  const release = await takeTurn();
  let t;
  try { t = await sequelize.transaction(); }
  catch (err) { release(); throw err; }
  for (const end of ['commit', 'rollback']) {
    const original = t[end].bind(t);
    t[end] = async (...args) => { try { return await original(...args); } finally { release(); } };
  }
  return t;
}

module.exports = { writeTransaction, createQueue, BUSY };
