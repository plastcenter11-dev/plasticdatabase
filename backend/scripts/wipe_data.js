// Empties the program of all business data so real work can start from a clean database: customers, suppliers,
// items, warehouses, invoices, receipts, checks, stock, financial years, the audit log ... everything.
//
// KEPT: the user accounts (and their passwords) and the Settings table (company name and address, options,
// protection, the backup folder). Add --only-admin to also delete every user except "admin".
//
// Run on the server computer, from the backend folder (in a PowerShell window):
//
//   node scripts/wipe_data.js
//   node scripts/wipe_data.js --only-admin
//   node scripts/wipe_data.js --database=other_name   (another database on the same MySQL; default: DB_NAME of .env)
//
// What it does, in this order:
//   1. shows the database it will work on and what is in it
//   2. asks for the password of the "admin" account of that database (typed hidden) - nothing is deleted
//      unless it is right
//   3. makes a full backup (scripts/backup.js) and stops if the backup fails - the backup is the way back
//   4. empties every table except users and settings; invoice numbers start again from 1
//
// There is no undo except restoring that backup (Settings > Backup > restore). Do not use it on a database that
// holds real data you still need.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const path = require('path');
const readline = require('readline');
const { Writable } = require('stream');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const KEEP = new Set(['users', 'settings']);
const args = process.argv.slice(2);
const onlyAdmin = args.includes('--only-admin');
const noBackup = args.includes('--no-backup'); // for tests on a throw-away database only
const dbArg = args.find(a => a.startsWith('--database='));

// one reader for the whole run, so lines typed (or piped) ahead of a question are not lost; a hidden answer is not echoed
let muted = false;
const echo = new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output: echo, terminal: !!process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
async function ask(question, { hidden = false } = {}) {
  process.stdout.write(question);
  muted = hidden;
  const { value } = await lines.next();
  muted = false;
  if (hidden) process.stdout.write('\n');
  return String(value ?? '').replace(/\r$/, '');
}

(async () => {
  const dbName = dbArg ? dbArg.slice('--database='.length).trim() : process.env.DB_NAME;
  if (!dbName) { console.error('No database name: set DB_NAME in backend/.env or pass --database=NAME.'); process.exitCode = 1; return; }
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER, password: process.env.DB_PASS, database: dbName,
  });
  try {
    const [tables] = await db.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name");
    const rowsOf = async (t) => (await db.query(`SELECT COUNT(*) AS c FROM \`${t}\``))[0][0].c;
    const filled = [];
    for (const { t } of tables) { if (KEEP.has(t)) continue; const c = await rowsOf(t); if (c) filled.push([t, c]); }
    const [users] = await db.query('SELECT username, password FROM users ORDER BY id');
    const admin = users.find(u => String(u.username).toLowerCase() === 'admin');

    console.log(`\nDatabase: ${dbName}${dbArg ? '   (chosen with --database)' : ''}`);
    if (!filled.length) console.log('Every data table is already empty.');
    else { console.log('Rows that will be DELETED:'); for (const [t, c] of filled) console.log(`  ${t.padEnd(28)} ${c}`); }
    console.log(`User accounts: ${users.map(u => u.username).join(', ') || '(none)'}  ->  ` +
      (onlyAdmin ? 'only "admin" is kept' : 'all kept (add --only-admin to delete the others)'));
    console.log('Settings (company details, options, protection): kept\n');

    if (!filled.length && !onlyAdmin) { console.log('Nothing to do.'); return; }
    if (!admin) { console.error('There is no "admin" account in this database, so the password cannot be checked. Nothing was deleted.'); process.exitCode = 1; return; }

    console.log('This cannot be undone except from a backup, which is made after you confirm.');
    const pw = await ask(`Type the password of the "admin" account of "${dbName}" (it is not shown) and press Enter: `, { hidden: true });
    if (!pw || !(await bcrypt.compare(pw, admin.password))) { console.log('Wrong admin password - nothing was deleted.'); process.exitCode = 1; return; }

    if (!noBackup) {
      console.log('\nMaking a backup first ...');
      const b = spawnSync(process.execPath, [path.join(__dirname, 'backup.js')], { stdio: 'inherit', cwd: path.join(__dirname, '..') });
      if (b.status !== 0) { console.error('\nThe backup FAILED, so nothing was deleted. Fix the backup first.'); process.exitCode = 1; return; }
    }

    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { t } of tables) if (!KEEP.has(t)) await db.query(`TRUNCATE TABLE \`${t}\``);
    if (onlyAdmin) await db.query("DELETE FROM users WHERE LOWER(username) <> 'admin'");
    await db.query('SET FOREIGN_KEY_CHECKS = 1');

    const left = [];
    for (const { t } of tables) { if (KEEP.has(t)) continue; const c = await rowsOf(t); if (c) left.push(`${t}=${c}`); }
    if (left.length) { console.error(`\nSomething was not emptied: ${left.join(', ')}`); process.exitCode = 1; return; }
    console.log('\nDone. The database is clean. Next: sign in, create the financial year, then the warehouses, items, customers and suppliers.');
  } finally {
    rl.close();
    await db.end();
  }
})().catch((e) => { console.error('Stopped:', e.message); process.exitCode = 1; });
