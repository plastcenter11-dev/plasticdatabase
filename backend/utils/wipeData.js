'use strict';

// Clearing all business data so real work can start from a clean database. Used by the "مسح البيانات" screen
// (routes/wipe.js) and by scripts/wipe_data.js.
//
// Everything is emptied except the user accounts and the Settings table (company details, options, protection,
// the backup folder). The caller decides which accounts stay; the backup taken first is its job too.
//
// It works on its own connection (never the Sequelize pool): FOREIGN_KEY_CHECKS is a per-connection setting and
// has to be off on the very connection that truncates.

const mysql = require('mysql2/promise');

const KEEP = new Set(['users', 'settings']);

const connect = (database = process.env.DB_NAME) => mysql.createConnection({
  host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER, password: process.env.DB_PASS, database,
});

const dataTables = async (db) => {
  const [tables] = await db.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name");
  return tables.map(r => r.t).filter(t => !KEEP.has(t));
};

const rowsOf = async (db, t) => (await db.query(`SELECT COUNT(*) AS c FROM \`${t}\``))[0][0].c;

// what a wipe would delete: the tables that hold rows, and the user accounts
async function plan(db) {
  const filled = [];
  for (const t of await dataTables(db)) { const c = await rowsOf(db, t); if (c) filled.push({ table: t, rows: c }); }
  const [users] = await db.query('SELECT id, username, role FROM users ORDER BY id');
  return { tables: filled, users };
}

// Empties every data table. `keepUsers`: null keeps every account; { id } or { username } deletes all the others.
// Returns the tables that were not empty afterwards (an empty list means it worked).
async function wipe(db, { keepUsers = null } = {}) {
  const tables = await dataTables(db);
  await db.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    for (const t of tables) await db.query(`TRUNCATE TABLE \`${t}\``);
    if (keepUsers?.id != null) await db.query('DELETE FROM users WHERE id <> ?', [keepUsers.id]);
    else if (keepUsers?.username) await db.query('DELETE FROM users WHERE LOWER(username) <> ?', [String(keepUsers.username).toLowerCase()]);
  } finally {
    await db.query('SET FOREIGN_KEY_CHECKS = 1');
  }
  const left = [];
  for (const t of tables) { const c = await rowsOf(db, t); if (c) left.push(`${t}=${c}`); }
  return left;
}

module.exports = { KEEP, connect, plan, wipe };
