// The management tools that can be given to a non-admin one by one (audit log, integrity check, options + company
// details, record protection) - and the ones that never can (users, wipe, backup/restore).

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const { sequelize, User, Settings } = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');

const SECRET = process.env.JWT_SECRET || 'secret';
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u.id, role: u.role }, SECRET)}` });
const mk = (name, permissions) => User.create({ username: name, password: 'x', role: 'user', permissions });

let admin, none, auditor, checker, optioner, protector, everything;

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  admin = await User.create({ username: 'admin_t', password: 'x', role: 'admin' });
  none = await mk('none_t', {});
  auditor = await mk('auditor_t', { audit_log: ['view'] });
  checker = await mk('checker_t', { integrity: ['view'] });
  optioner = await mk('optioner_t', { options: ['view', 'edit'] });
  protector = await mk('protector_t', { record_protection: ['view', 'edit'] });
  everything = await mk('everything_t', { audit_log: ['view'], integrity: ['view'], options: ['view', 'edit'], record_protection: ['view', 'edit'] });
});

describe('audit log and integrity check', () => {
  test('open with the view permission, closed without it', async () => {
    expect((await request(app).get('/api/audit-logs').set(as(auditor))).status).toBe(200);
    expect((await request(app).get('/api/audit-logs').set(as(none))).status).toBe(403);
    expect((await request(app).get('/api/audit-logs').set(as(checker))).status).toBe(403);
    expect((await request(app).get('/api/integrity').set(as(checker))).status).toBe(200);
    expect((await request(app).get('/api/integrity').set(as(none))).status).toBe(403);
    expect((await request(app).get('/api/integrity').set(as(auditor))).status).toBe(403);
    expect((await request(app).get('/api/audit-logs').set(as(admin))).status).toBe(200);
  });
});

describe('options, company details and record protection', () => {
  const put = (u, body) => request(app).put('/api/settings').set(as(u)).send(body);
  const read = async (key) => (await Settings.findOne({ where: { key } }))?.value;

  test('the options permission changes options and company details only', async () => {
    expect((await put(optioner, { opt_block_below_cost: '1', company_name: 'شركة' })).status).toBe(200);
    expect(await read('opt_block_below_cost')).toBe('1');
    expect(await read('company_name')).toBe('شركة');
    expect((await put(optioner, { protect_until: '2026-01-01' })).status).toBe(403);
    expect(await read('protect_until')).toBeUndefined();
  });

  test('the record-protection permission changes the protection date only', async () => {
    expect((await put(protector, { protect_until: '2026-01-31' })).status).toBe(200);
    expect(await read('protect_until')).toBe('2026-01-31');
    expect((await put(protector, { opt_auto_tax: '0' })).status).toBe(403);
    expect(await read('opt_auto_tax')).toBeUndefined();
  });

  test('one key that is not allowed refuses the whole request, nothing is saved', async () => {
    expect((await put(optioner, { opt_auto_tax: '0', protect_until: '2026-02-01' })).status).toBe(403);
    expect(await read('opt_auto_tax')).toBeUndefined();
  });

  test('other keys (like the backup copy folder) are the admin\'s alone, even with every permission', async () => {
    expect((await put(everything, { backup_copy_dir: 'C:\\somewhere' })).status).toBe(403);
    expect((await put(everything, { anything_else: '1' })).status).toBe(403);
    expect(await read('backup_copy_dir')).toBeUndefined();
    expect((await put(admin, { backup_copy_dir: 'C:\\somewhere' })).status).toBe(200);
  });

  test('without the permission nothing can be read or changed', async () => {
    expect((await put(none, { opt_auto_tax: '0' })).status).toBe(403);
    expect((await put(none, {})).status).toBe(403);
    expect((await put(everything, {})).status).toBe(403);
    expect((await request(app).get('/api/settings').set(as(none))).status).toBe(403);
  });

  test('reading shows a user only the settings of the tools they have', async () => {
    await Settings.upsert({ key: 'company_name', value: 'X' });
    await Settings.upsert({ key: 'protect_until', value: '2026-01-31' });
    await Settings.upsert({ key: 'backup_copy_dir', value: 'C:\\secret' });
    const o = (await request(app).get('/api/settings').set(as(optioner))).body;
    expect(o).toEqual({ company_name: 'X' });
    const p = (await request(app).get('/api/settings').set(as(protector))).body;
    expect(p).toEqual({ protect_until: '2026-01-31' });
    const e = (await request(app).get('/api/settings').set(as(everything))).body;
    expect(e).toEqual({ company_name: 'X', protect_until: '2026-01-31' });
    expect((await request(app).get('/api/settings').set(as(admin))).body.backup_copy_dir).toBe('C:\\secret');
  });
});

describe('what no permission can open', () => {
  test('users, wipe, backup and restore stay admin-only whatever is ticked', async () => {
    for (const [method, url] of [
      ['get', '/api/users'], ['post', '/api/users'], ['put', '/api/users/1'], ['delete', '/api/users/1'],
      ['get', '/api/wipe'], ['post', '/api/wipe'],
      ['get', '/api/backup'], ['get', '/api/backup/sql'], ['get', '/api/backup/status'], ['post', '/api/backup/run'], ['post', '/api/backup/restore'],
      ['get', '/api/backup/copy'], ['put', '/api/backup/copy'],
      ['post', '/api/financial-years/1/close'], ['post', '/api/financial-years/1/reopen'],
    ]) {
      const res = await request(app)[method](url).set(as(everything)).send({});
      expect([method, url, res.status]).toEqual([method, url, 403]);
    }
  });
});
