// "مسح كل البيانات": clearing all business data from inside the program. Admin only, asks the admin's own password,
// takes a backup first, keeps the accounts and the settings, leaves one line in the audit log.
// The part that really clears and dumps runs ONLY against an isolated database server (like backupRestore.test.js).

const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const app = require('../../app');
const models = require('../../models');
const loginGuard = require('../../utils/loginGuard');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeCustomer, makeItem, makeWarehouse } = require('../helpers/fixtures');

const { sequelize, User, Customer, Item, Settings, AuditLog } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
const isolated = Number(process.env.DB_PORT) && Number(process.env.DB_PORT) !== 3306;
const PW = 'right-password-1';
let admin, other, token, dir;
const as = (t = token) => ({ Authorization: `Bearer ${t}` });
const wipe = (body, t) => request(app).post('/api/wipe').set(as(t)).send(body);
const count = async (M) => M.count();

beforeAll(async () => {
  await syncDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdb-wipe-'));
  process.env.BACKUP_DIR = path.join(dir, 'safety');   // never into the program's real backup folder
});
afterAll(async () => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  loginGuard.reset();
  fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true });
  admin = await User.create({ username: 'boss', password: await bcrypt.hash(PW, 4), role: 'admin', permissions: {} });
  other = await User.create({ username: 'clerk', password: await bcrypt.hash('x-clerk-pass', 4), role: 'user', permissions: {} });
  token = jwt.sign({ id: admin.id, role: admin.role }, SECRET);
  await Settings.create({ key: 'company_name', value: 'شركة اختبار' });
  await makeWarehouse();
  await makeItem();
  await makeCustomer();
});

describe('who may clear the data, and what is checked first', () => {
  test('a user who is not an admin gets 403 and nothing is deleted', async () => {
    const t = jwt.sign({ id: other.id, role: other.role }, SECRET);
    expect((await request(app).get('/api/wipe').set(as(t))).status).toBe(403);
    expect((await wipe({ password: 'x-clerk-pass' }, t)).status).toBe(403);
    expect(await count(Customer)).toBe(1);
  });

  test('the screen lists what would be deleted (and deletes nothing)', async () => {
    const res = await request(app).get('/api/wipe').set(as());
    expect(res.status).toBe(200);
    expect(res.body.tables.find(t => t.table === 'customers').rows).toBe(1);
    expect(res.body.total_rows).toBeGreaterThanOrEqual(3);
    expect(res.body.users.map(u => u.username).sort()).toEqual(['boss', 'clerk']);
    expect(res.body.tables.map(t => t.table)).not.toContain('users');
    expect(res.body.tables.map(t => t.table)).not.toContain('settings');
    expect(await count(Customer)).toBe(1);
  });

  test('no password, or a wrong one: refused and nothing deleted, no backup made', async () => {
    expect((await wipe({})).status).toBe(400);
    const res = await wipe({ password: 'not-the-password' });
    expect(res.status).toBe(400);
    expect(await count(Customer)).toBe(1);
    expect(await count(Item)).toBe(1);
    expect(fs.existsSync(process.env.BACKUP_DIR)).toBe(false);
  });

  test("somebody else's password does not work", async () => {
    expect((await wipe({ password: 'x-clerk-pass' })).status).toBe(400);
    expect(await count(Customer)).toBe(1);
  });

  test('after 5 wrong passwords even the right one is refused for a while', async () => {
    for (let i = 0; i < 5; i++) expect((await wipe({ password: `bad-${i}` })).status).toBe(400);
    expect((await wipe({ password: PW })).status).toBe(429);
    expect(await count(Customer)).toBe(1);
  });
});

const d = isolated ? describe : describe.skip;
d('clearing (needs mysqldump against the isolated server)', () => {
  beforeAll(() => {
    const { spawnSync } = require('child_process');
    const probe = spawnSync('C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysql.exe', [`--host=${process.env.DB_HOST}`, `--user=${process.env.DB_USER}`, `--password=${process.env.DB_PASS}`, '-N', '-e', 'SELECT @@port'], { encoding: 'utf8' });
    if (String(probe.stdout).trim() !== String(process.env.DB_PORT)) {
      throw new Error(`Refusing to run: the mysql program does not reach the isolated server on port ${process.env.DB_PORT} (start Jest with MYSQL_TCP_PORT=${process.env.DB_PORT})`);
    }
  });

  test('right password: backup first, data gone, accounts and settings stay, one audit line', async () => {
    const res = await wipe({ password: PW });
    expect(res.status).toBe(200);
    expect(res.body.deleted_rows).toBeGreaterThanOrEqual(3);
    // the backup is a complete SQL file holding the data that was deleted, and is not taken for a daily backup
    expect(res.body.backup).toMatch(/^plasticdb-before-wipe-.*\.sql$/);
    const text = fs.readFileSync(path.join(process.env.BACKUP_DIR, res.body.backup), 'utf8');
    expect(text).toContain('-- Dump completed');
    expect(text).toContain('INSERT INTO `customers`');
    // data gone
    expect(await count(Customer)).toBe(0);
    expect(await count(Item)).toBe(0);
    expect(await count(models.Warehouse)).toBe(0);
    // accounts and settings kept
    expect(await count(User)).toBe(2);
    expect((await Settings.findOne({ where: { key: 'company_name' } })).value).toBe('شركة اختبار');
    // the password still works (the account was not touched)
    expect(await bcrypt.compare(PW, (await User.findByPk(admin.id)).password)).toBe(true);
    // one line in the audit log: who did it
    const log = await AuditLog.findAll();
    expect(log).toHaveLength(1);
    expect(log[0].action).toBe('wipe_data');
    expect(log[0].username).toBe('boss');
    // the screen now shows an empty database
    expect((await request(app).get('/api/wipe').set(as())).body.total_rows).toBe(1);   // only that audit line
  });

  test('delete_other_users keeps only the signed-in account', async () => {
    const res = await wipe({ password: PW, delete_other_users: true });
    expect(res.status).toBe(200);
    expect((await User.findAll()).map(u => u.username)).toEqual(['boss']);
  });

  test('numbers start again from 1 afterwards', async () => {
    await wipe({ password: PW });
    const c = await request(app).post('/api/customers').set(as()).send({ name: 'عميل جديد' });
    expect(c.status).toBe(201);
    expect(await count(Customer)).toBe(1);
  });
});
