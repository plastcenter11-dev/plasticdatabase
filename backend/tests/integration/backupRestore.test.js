// Restoring and downloading backups from inside the program, including with damaged files.
// Runs ONLY against an isolated database server (it restores over a database), never the real one.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const os = require('os');
const path = require('path');
const app = require('../../app');
const models = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeCustomer, makeItem } = require('../helpers/fixtures');

const { sequelize, User, Customer, Item } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
const isolated = Number(process.env.DB_PORT) && Number(process.env.DB_PORT) !== 3306;
const d = isolated ? describe : describe.skip;
let token, dir;
const as = () => ({ Authorization: `Bearer ${token}` });
const download = () => request(app).get('/api/backup/sql').set(as()).buffer(true).parse((res, cb) => { const parts = []; res.on('data', p => parts.push(p)); res.on('end', () => cb(null, Buffer.concat(parts))); });
const restore = (content, name = 'b.sql') => { const f = path.join(dir, name); fs.writeFileSync(f, content); return request(app).post('/api/backup/restore').set(as()).attach('file', f); };
const safetyCopies = () => (fs.existsSync(process.env.BACKUP_DIR) ? fs.readdirSync(process.env.BACKUP_DIR) : []);
const state = async () => {
  const q = async (s) => { try { return (await sequelize.query(s))[0]; } catch { return 'TABLE MISSING'; } };
  return { customers: await q('SELECT id, name, balance FROM customers ORDER BY id'), items: await q('SELECT id, name FROM items ORDER BY id'), users: await q('SELECT id, username FROM users ORDER BY id') };
};

beforeAll(async () => {
  if (!isolated) return;
  // The mysql / mysqldump programs the routes start take the port from MYSQL_TCP_PORT, which has to be set in the
  // environment Jest was started with. Refuse to go on unless they really reach the isolated server: these tests
  // restore over a database.
  const { spawnSync } = require('child_process');
  const probe = spawnSync('C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysql.exe', [`--host=${process.env.DB_HOST}`, `--user=${process.env.DB_USER}`, `--password=${process.env.DB_PASS}`, '-N', '-e', 'SELECT @@port'], { encoding: 'utf8' });
  if (String(probe.stdout).trim() !== String(process.env.DB_PORT)) {
    throw new Error(`Refusing to run: the mysql program does not reach the isolated server on port ${process.env.DB_PORT} (start Jest with MYSQL_TCP_PORT=${process.env.DB_PORT})`);
  }
  await syncDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdb-restore-'));
  process.env.BACKUP_DIR = path.join(dir, 'safety');   // never into the program's real backup folder
});
afterAll(async () => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); await sequelize.close(); });

d('backup download and restore', () => {
  let good, original;
  beforeEach(async () => {
    await sequelize.sync({ force: true });
    await truncateAll();
    fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true });
    const admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
    token = jwt.sign({ id: admin.id, role: admin.role }, SECRET);
    for (let i = 1; i <= 30; i++) { await makeCustomer({ name: `عميل ${i}`, balance: i * 10 }); await makeItem({ name: `صنف ${i}` }); }
    const res = await download();
    expect(res.status).toBe(200);
    good = res.body;
    original = await state();
  });

  test('the downloaded backup is complete, and restoring it brings everything back exactly', async () => {
    expect(good.toString('utf8')).toContain('-- Dump completed');
    await Customer.destroy({ where: {} });
    await Item.update({ name: 'تغير' }, { where: {} });
    const res = await restore(good);
    expect(res.status).toBe(200);
    expect(await state()).toEqual(original);
    // what was there just before the restore is kept
    expect(safetyCopies()).toEqual([res.body.safety_copy]);
    expect(res.body.safety_copy).not.toMatch(/^plasticdb-backup-/);   // never taken for a daily backup
    expect(fs.readFileSync(path.join(process.env.BACKUP_DIR, res.body.safety_copy), 'utf8')).toContain('تغير');
  });

  test('a file that is not a backup at all is refused and nothing changes', async () => {
    const res = await restore('this is not sql at all', 'junk.sql');
    process.stdout.write(`RESTORE junk file: ${JSON.stringify({ status: res.status, error: res.body.error })}\n`);
    expect(res.status).toBe(400);
    expect(await state()).toEqual(original);
    expect(safetyCopies()).toEqual([]);
  });

  test('an empty file', async () => {
    const res = await restore('', 'empty.sql');
    process.stdout.write(`RESTORE empty file: ${JSON.stringify({ status: res.status, body: res.body, unchanged: JSON.stringify(await state()) === JSON.stringify(original) })}\n`);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('فاضي');
    expect(await state()).toEqual(original);
  });

  test.each([0.35, 0.6, 0.85])('a backup cut off after %s of its length (interrupted copy or download)', async (part) => {
    await Customer.create({ name: 'اتضاف بعد النسخة', balance: 5 });
    const current = await state();
    const res = await restore(good.subarray(0, Math.floor(good.length * part)), 'cut.sql');
    const after = await state();
    const describeTable = (v) => (v === 'TABLE MISSING' ? v : `${v.length} rows`);
    process.stdout.write(`RESTORE cut at ${part}: ${JSON.stringify({ status: res.status, message: res.body.message || res.body.error, customers: describeTable(after.customers), items: describeTable(after.items), users: describeTable(after.users) })}\n`);
    expect({ refused: res.status >= 400, unchanged: JSON.stringify(after) === JSON.stringify(current) }).toEqual({ refused: true, unchanged: true });
  });

  test('a complete-looking file that fails half way: the data from before is put back', async () => {
    await Customer.create({ name: 'اتضاف بعد النسخة', balance: 5 });
    const current = await state();
    const text = good.toString('utf8');
    const at = text.indexOf('CREATE TABLE `items`');
    expect(at).toBeGreaterThan(text.indexOf('CREATE TABLE `customers`'));   // customers are already overwritten when it fails
    const res = await restore(`${text.slice(0, at)}THIS IS NOT SQL;\n${text.slice(at)}`, 'broken.sql');
    process.stdout.write(`RESTORE broken in the middle: ${JSON.stringify({ status: res.status, error: res.body.error })}\n`);
    expect(res.status).toBe(500);
    expect(res.body.error).toContain('رجعت البيانات');
    expect(await state()).toEqual(current);
    expect(safetyCopies()).toHaveLength(1);
  });

  test('no safety copy possible: nothing is restored', async () => {
    await Customer.create({ name: 'اتضاف بعد النسخة', balance: 5 });
    const current = await state();
    const pass = process.env.DB_PASS;
    process.env.DB_PASS = 'wrong-password';
    const res = await restore(good);
    process.env.DB_PASS = pass;
    expect(res.status).toBe(500);
    expect(res.body.error).toContain('نسخة أمان');
    expect(await state()).toEqual(current);
    expect(safetyCopies()).toEqual([]);
  });

  test('a download that fails must not look like a good backup', async () => {
    const pass = process.env.DB_PASS;
    process.env.DB_PASS = 'wrong-password';
    const res = await download();
    process.env.DB_PASS = pass;
    process.stdout.write(`DOWNLOAD with mysqldump failing: ${JSON.stringify({ status: res.status, bytes: res.body.length })}\n`);
    expect(res.status).toBe(500);
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(JSON.parse(res.body.toString('utf8')).error).toContain('لم يتم تحميل');
  });
});
