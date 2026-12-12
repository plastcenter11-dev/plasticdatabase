'use strict';

// Downloading and restoring the database as an SQL file, so that a failure can never look like success and a
// restore can never leave the data half old and half new:
//   - a backup is only handed out when mysqldump finished and the file is complete;
//   - a file is only restored when it is a complete backup of this program;
//   - a safety copy of the current data is taken first, and put back if the restore fails.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { dumpArgs, connectArgs } = require('./backupRun');
const { badRequest } = require('./clean');

const BACKUP_DIR = () => process.env.BACKUP_DIR || path.join(__dirname, '..', '..', 'database');

function findMysqlBin(exe) {
  const candidates = [
    `C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\${exe}`,
    `C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\${exe}`,
    `C:\\Program Files\\MySQL\\MySQL Server 5.7\\bin\\${exe}`,
    `C:\\xampp\\mysql\\bin\\${exe}`,
    `C:\\wamp64\\bin\\mysql\\mysql8.0\\bin\\${exe}`,
    `C:\\wamp64\\bin\\mysql\\mysql5.7\\bin\\${exe}`,
  ];
  for (const p of candidates) { if (fs.existsSync(p)) return p; }
  return exe; // fallback: hope it's in PATH
}

const connection = () => ({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASS, database: process.env.DB_NAME });
const lastError = (stderr) => (String(stderr).split(/\r?\n/).filter(l => /error/i.test(l)).pop() || String(stderr).trim().split(/\r?\n/).pop() || '').trim();

// null when `file` is a complete SQL backup of this program, else what is wrong with it
function backupProblem(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(fd);
    if (!size) return 'الملف فاضي';
    const read = (position, length) => {
      const buffer = Buffer.alloc(length);
      return buffer.toString('latin1', 0, fs.readSync(fd, buffer, 0, length, position));
    };
    if (!/(MySQL|MariaDB) dump/.test(read(0, 600))) return 'الملف ده مش نسخة احتياطية SQL';
    if (!/-- Dump completed/.test(read(Math.max(0, size - 600), 600))) return 'النسخة ناقصة (النسخ أو التحميل اتقطع قبل ما يخلص)';
    // read in pieces (a large database does not fit in one string), overlapping so the words are never split
    const marker = 'CREATE TABLE `users`';
    for (let at = 0; at < size; at += 1 << 20) {
      if (read(at, (1 << 20) + marker.length).includes(marker)) return null;
    }
    return 'النسخة دي مش بتاعة البرنامج';
  } catch {
    return 'تعذرت قراءة الملف';
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// resolves only when the dump finished and the file is complete
function dumpToFile(file) {
  return new Promise((resolve, reject) => {
    const proc = spawn(findMysqlBin('mysqldump.exe'), dumpArgs(connection()));
    const out = fs.createWriteStream(file);
    let stderr = '', code = null, written = false;
    const done = () => {
      if (code === null || !written) return;
      if (code !== 0) return reject(new Error(lastError(stderr) || `mysqldump ${code}`));
      const problem = backupProblem(file);
      return problem ? reject(new Error(problem)) : resolve(file);
    };
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.stdout.pipe(out);
    out.on('finish', () => { written = true; done(); });
    out.on('error', reject);
    proc.on('error', reject);
    proc.on('close', (c) => { code = c; done(); });
  });
}

function importFile(file) {
  return new Promise((resolve, reject) => {
    const { host, user, password, database } = connection();
    const args = [`--host=${host}`, `--user=${user}`, `--password=${password}`, ...connectArgs(host), database];
    const proc = spawn(findMysqlBin('mysql.exe'), args);
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.stdin.on('error', () => {});   // mysql stopped reading: its exit code and message say why
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(lastError(stderr) || `mysql ${code}`))));
    fs.createReadStream(file).on('error', reject).pipe(proc.stdin);
  });
}

const SAFETY = 'plasticdb-before-restore-';
const KEEP_SAFETY_COPIES = 10;

function pruneSafetyCopies(dir) {
  const old = fs.readdirSync(dir).filter(f => f.startsWith(SAFETY) && f.endsWith('.sql')).sort().slice(0, -KEEP_SAFETY_COPIES);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
}

let restoring = false;

// Restores `file` over the database. Returns the path of the safety copy taken just before.
async function restoreDatabase(file) {
  const problem = backupProblem(file);
  if (problem) throw badRequest(`${problem} — لم يتغير أي شيء`);
  if (restoring) throw Object.assign(new Error('فيه استعادة شغالة بالفعل'), { status: 409 });
  restoring = true;
  try {
    fs.mkdirSync(BACKUP_DIR(), { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    // not named "plasticdb-backup-…": it must not pass for a daily backup (dashboard warning, verify:backup)
    const safety = path.join(BACKUP_DIR(), `${SAFETY}${stamp}.sql`);
    try { await dumpToFile(safety); }
    catch (err) {
      fs.rmSync(safety, { force: true });
      console.error('Restore: safety copy failed:', err.message);
      throw Object.assign(new Error('تعذر أخذ نسخة أمان قبل الاستعادة — لم يتغير أي شيء'), { status: 500 });
    }
    try { await importFile(file); }
    catch (err) {
      console.error('Restore failed:', err.message);
      try { await importFile(safety); }
      catch (again) {
        console.error('Restore: putting the safety copy back failed:', again.message);
        throw Object.assign(new Error(`فشلت الاستعادة ولم يمكن إرجاع البيانات تلقائياً. نسخة الأمان محفوظة في: ${safety}`), { status: 500 });
      }
      throw Object.assign(new Error('فشلت الاستعادة، ورجعت البيانات زي ما كانت قبلها'), { status: 500 });
    }
    pruneSafetyCopies(BACKUP_DIR());
    return safety;
  } finally {
    restoring = false;
  }
}

// A complete copy of the database before something destructive (clearing all data). Not named
// "plasticdb-backup-…" so it never passes for a daily backup, and the daily job never deletes it. Returns the path;
// throws (and leaves no half file) when the copy could not be made.
const BEFORE_WIPE = 'plasticdb-before-wipe-';
async function copyBeforeWipe() {
  fs.mkdirSync(BACKUP_DIR(), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const file = path.join(BACKUP_DIR(), `${BEFORE_WIPE}${stamp}.sql`);
  try { await dumpToFile(file); }
  catch (err) { fs.rmSync(file, { force: true }); throw err; }
  return file;
}

module.exports = { findMysqlBin, backupProblem, dumpToFile, importFile, restoreDatabase, copyBeforeWipe };
