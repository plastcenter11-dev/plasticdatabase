// The maintenance scripts in backend/scripts, run as the real programs they are (child processes) against the test
// database: reset_password, check_invariants, daily, backup, verify_backup, recompute_purchase_cost,
// recompute_item_prices (dry run) and repair_delivery_invoices.
// Backups go to a throw-away folder (PLASTICDB_BACKUP_DIR), never into the project's database/ folder.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const models = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');

const { sequelize, User, Item, Stock, SalesInvoice, SalesInvoiceItem, DeliveryNote } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
jest.setTimeout(180000);

let dir, token, w1, supplier, customer;

const run = (script, args = [], env = {}) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', script), ...args], {
  encoding: 'utf8', timeout: 150000, maxBuffer: 1 << 26, env: { ...process.env, PLASTICDB_BACKUP_DIR: dir, ...env },
});
const out = (r) => `${r.stdout}${r.stderr}`;
const as = () => ({ Authorization: `Bearer ${token}` });
const post = (url, body) => request(app).post(url).set(as()).send(body);

async function buy(item, kg, price, date) {
  const created = await post('/api/purchase-invoices', { supplier_id: supplier.id, warehouse_id: w1.id, date, tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: kg, price, discount: 0 }] });
  expect(created.status).toBe(201);
  expect((await post(`/api/purchase-invoices/${created.body.id}/post`, {})).status).toBe(200);
}
const backups = () => fs.readdirSync(dir).filter(f => /^plasticdb-backup-.*\.sql$/.test(f));

beforeAll(async () => {
  expect(process.env.DB_NAME).toMatch(/test/i);          // the scripts below inherit this database
  await syncDb();
});
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plasticdb-maint-'));
  const admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
  token = jwt.sign({ id: admin.id, role: 'admin' }, SECRET);
  w1 = await makeWarehouse({ name: 'W1' });
  supplier = await makeSupplier();
  customer = await makeCustomer({ name: 'عميل نسخة' });
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('reset_password', () => {
  const makeUser = async (extra = {}) => User.create({ username: 'sami', password: await bcrypt.hash('old-pass-1', 10), role: 'user', permissions: {}, ...extra });
  const login = (username, password) => request(app).post('/api/auth/login').send({ username, password });

  test('the new password works, the old one and old sessions stop, a switched-off account is switched on', async () => {
    const u = await makeUser({ is_active: false });
    const oldSession = jwt.sign({ id: u.id, role: 'user', iat: Math.floor(Date.now() / 1000) - 120 }, SECRET, { expiresIn: '12h' });
    const r = run('reset_password.js', ['brand-new-pass-9', 'sami']);
    expect(r.status).toBe(0);
    expect(out(r)).toMatch(/Done: "sami"/);
    expect((await login('sami', 'brand-new-pass-9')).status).toBe(200);
    expect((await login('sami', 'old-pass-1')).status).toBe(401);
    expect((await request(app).get('/api/customers').set({ Authorization: `Bearer ${oldSession}` })).status).toBe(401);
  });

  test('with no user name it is the "admin" account', async () => {
    await User.create({ username: 'admin', password: await bcrypt.hash('old-pass-1', 10), role: 'admin', permissions: {} });
    expect(run('reset_password.js', ['another-pass-77']).status).toBe(0);
    expect((await login('admin', 'another-pass-77')).status).toBe(200);
  });

  test('a short password, an unknown user and no arguments are refused and change nothing', async () => {
    await makeUser();
    const short = run('reset_password.js', ['short', 'sami']);
    expect(short.status).toBe(1);
    expect(out(short)).toMatch(/at least 8/);
    const unknown = run('reset_password.js', ['long-enough-pass', 'nobody']);
    expect(unknown.status).toBe(1);
    expect(out(unknown)).toMatch(/There is no user "nobody"/);
    expect(out(unknown)).toMatch(/sami/);               // it lists the users that do exist
    const none = run('reset_password.js', []);
    expect(none.status).toBe(1);
    expect(out(none)).toMatch(/Usage/);
    expect((await login('sami', 'old-pass-1')).status).toBe(200);
  });
});

describe('check_invariants, daily, backup, verify_backup', () => {
  let item;
  beforeEach(async () => {
    item = await makeItem({ purchase_price: 0 });
    await buy(item, 100, 10, '2026-03-01');
  });
  const tamper = () => Stock.update({ weight: 1 }, { where: { item_id: item.id } });
  const untamper = () => Stock.update({ weight: 100 }, { where: { item_id: item.id } });

  test('check_invariants: clean data exits 0, damaged stock exits 1 and says what is wrong', async () => {
    const clean = run('check_invariants.js', ['--json']);
    expect(clean.status).toBe(0);
    expect(JSON.parse(clean.stdout).errors).toBe(0);
    await tamper();
    const bad = run('check_invariants.js', ['--json']);
    expect(bad.status).toBe(1);
    const report = JSON.parse(bad.stdout);
    expect(report.errors).toBeGreaterThan(0);
    expect(run('check_invariants.js').stdout).toMatch(/✗/);      // the readable report marks it too
  });

  test('backup: writes a dump with the data, prunes only old backup files', async () => {
    const old = path.join(dir, 'plasticdb-backup-2020-01-01_0000.sql');
    const other = path.join(dir, 'other-notes.sql');
    const note = path.join(dir, 'keep-me.txt');
    for (const f of [old, other, note]) fs.writeFileSync(f, 'x');
    const longAgo = new Date(Date.now() - 40 * 24 * 3600 * 1000);
    for (const f of [old, other, note]) fs.utimesSync(f, longAgo, longAgo);
    const r = run('backup.js');
    expect(r.status).toBe(0);
    const files = backups();
    expect(files.length).toBe(1);                                // the old one is gone, the new one is there
    expect(fs.readFileSync(path.join(dir, files[0]), 'utf8')).toContain('عميل نسخة');
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);                     // not named like a backup: never touched
    expect(fs.existsSync(note)).toBe(true);
  });

  test('daily: backup + invariants; a failing check leaves the marker file, a clean one removes it', async () => {
    expect(run('daily.js').status).toBe(0);
    expect(backups().length).toBe(1);
    expect(fs.existsSync(path.join(dir, 'invariants-latest.txt'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'INVARIANTS-FAILED.txt'))).toBe(false);
    await tamper();
    expect(run('daily.js').status).toBe(1);
    expect(fs.existsSync(path.join(dir, 'INVARIANTS-FAILED.txt'))).toBe(true);
    await untamper();
    expect(run('daily.js').status).toBe(0);
    expect(fs.existsSync(path.join(dir, 'INVARIANTS-FAILED.txt'))).toBe(false);
  });

  test('verify_backup: a good backup restores; a newest backup with no tables is reported', async () => {
    expect(run('backup.js').status).toBe(0);
    const good = run('verify_backup.js');
    expect(out(good)).toMatch(/backup restore verified/);
    expect(good.status).toBe(0);
    fs.writeFileSync(path.join(dir, 'plasticdb-backup-9999-12-31_2359.sql'), '-- nothing in here\n');
    const bad = run('verify_backup.js');
    expect(bad.status).toBe(1);
    expect(out(bad)).toMatch(/FAILED/);
    expect(out(bad)).toMatch(/missing tables/);
  });
});

describe('cost and repair scripts: dry run writes nothing, --apply writes, a second run finds nothing', () => {
  test('recompute_purchase_cost: newest purchase BY DATE, never-bought items left alone', async () => {
    const a = await makeItem({ purchase_price: 0 });
    const never = await makeItem({ purchase_price: 7 });
    await buy(a, 100, 20, '2026-03-10');
    await buy(a, 100, 10, '2026-03-01');                          // older date, posted later: must not win
    await Item.update({ purchase_price: 5 }, { where: { id: a.id } });   // a wrong cost, as old data may have
    const cost = async (i) => Number((await Item.findByPk(i.id)).purchase_price);

    const dry = run('recompute_purchase_cost.js');
    expect(dry.status).toBe(0);
    expect(out(dry)).toMatch(/1 item\(s\) to change \(nothing written/);
    expect(out(dry)).toMatch(/5 -> 20/);
    expect(await cost(a)).toBe(5);

    const applied = run('recompute_purchase_cost.js', ['--apply']);
    expect(applied.status).toBe(0);
    expect(out(applied)).toMatch(/\(WRITING\)/);
    expect(await cost(a)).toBe(20);
    expect(await cost(never)).toBe(7);

    expect(out(run('recompute_purchase_cost.js', ['--apply']))).toMatch(/0 item\(s\) to change/);
  });

  test('recompute_item_prices: without --apply it only reports', async () => {
    const a = await makeItem({ purchase_price: 0 });
    await buy(a, 100, 20, '2026-03-10');
    await Item.update({ purchase_price: 5 }, { where: { id: a.id } });
    const r = run('recompute_item_prices.js');
    expect(r.status).toBe(0);
    expect(out(r)).toMatch(/dry run/);
    expect(Number((await Item.findByPk(a.id)).purchase_price)).toBe(5);
  });

  test('repair_delivery_invoices: fixes only invoices made from a delivery note', async () => {
    const item = await makeItem();
    const mk = async () => {
      const r = await post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: w1.id, date: '2026-03-05', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 10, price: 15 }] });
      expect(r.status).toBe(201);
      return r.body.id;
    };
    const fromNote = await mk();
    const normal = await mk();
    const note = await DeliveryNote.create({ note_no: 1, date: '2026-03-05', status: 'delivered', customer_id: customer.id, warehouse_id: w1.id });
    // the old bug: header rate 14 although nothing was taxed, line total 171 = 150 + tax
    await SalesInvoice.update({ delivery_note_id: note.id, tax_rate: 14 }, { where: { id: fromNote } });
    await SalesInvoiceItem.update({ total: 171 }, { where: { invoice_id: fromNote } });
    await SalesInvoiceItem.update({ total: 171 }, { where: { invoice_id: normal } });
    const line = async (id) => Number((await SalesInvoiceItem.findOne({ where: { invoice_id: id } })).total);
    const rate = async (id) => Number((await SalesInvoice.findByPk(id)).tax_rate);

    const dry = run('repair_delivery_invoices.js');
    expect(dry.status).toBe(0);
    expect(out(dry)).toMatch(/line 171 -> 150; tax rate 14 -> 0/);
    expect(out(dry)).toMatch(/1 invoice\(s\) would change/);
    expect(await line(fromNote)).toBe(171);
    expect(await rate(fromNote)).toBe(14);

    const applied = run('repair_delivery_invoices.js', ['--apply']);
    expect(out(applied)).toMatch(/Repaired 1 invoice/);
    expect(await line(fromNote)).toBe(150);
    expect(await rate(fromNote)).toBe(0);
    expect(await line(normal)).toBe(171);                          // not from a delivery note: left alone

    expect(out(run('repair_delivery_invoices.js'))).toMatch(/Nothing to repair/);
  });
});
