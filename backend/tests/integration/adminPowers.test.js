// The powers only an admin account has (users, wipe, backup, closing years, editing / seeing closed years) can be
// taken away from one admin account at a time; and a restricted admin cannot get around it.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const { sequelize, User, FinancialYear } = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');

const SECRET = process.env.JWT_SECRET || 'secret';
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u.id, role: u.role }, SECRET)}` });
const mkAdmin = (name, deny) => User.create({ username: name, password: 'x', role: 'admin', permissions: deny ? { admin_deny: deny } : {} });

let owner;
beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => { await truncateAll(); owner = await mkAdmin('owner_p'); });

const ALL = ['users', 'wipe', 'backup', 'year_create', 'year_close', 'year_edit_closed', 'year_view_closed'];
const status = async (u, method, url, body = {}) => (await request(app)[method](url).set(as(u)).send(body)).status;

describe('each power can be taken away on its own', () => {
  test('users', async () => {
    const a = await mkAdmin('no_users', ['users']);
    expect(await status(a, 'get', '/api/users')).toBe(403);
    expect(await status(a, 'post', '/api/users', { username: 'x', password: 'abcdef123' })).toBe(403);
    expect(await status(a, 'get', '/api/wipe')).toBe(200);          // the others stay
    expect(await status(owner, 'get', '/api/users')).toBe(200);
  });
  test('wipe', async () => {
    const a = await mkAdmin('no_wipe', ['wipe']);
    expect(await status(a, 'get', '/api/wipe')).toBe(403);
    expect(await status(a, 'post', '/api/wipe', { password: 'x' })).toBe(403);
    expect(await status(owner, 'get', '/api/wipe')).toBe(200);
    expect(await status(a, 'get', '/api/users')).toBe(200);
  });
  test('backup: every backup route', async () => {
    const a = await mkAdmin('no_backup', ['backup']);
    for (const [m, u] of [['get', '/api/backup'], ['get', '/api/backup/sql'], ['get', '/api/backup/status'], ['post', '/api/backup/run'], ['post', '/api/backup/restore'], ['get', '/api/backup/copy'], ['put', '/api/backup/copy'], ['get', '/api/backup/browse']]) {
      expect([m, u, await status(a, m, u)]).toEqual([m, u, 403]);
    }
    expect(await status(owner, 'get', '/api/backup/status')).toBe(200);
  });
  test('adding a new year', async () => {
    const year = (n) => ({ name: String(n), start_date: `${n}-01-01`, end_date: `${n}-12-31` });
    const a = await mkAdmin('no_create_year', ['year_create']);
    expect(await status(a, 'post', '/api/financial-years', year(2031))).toBe(403);
    expect(await status(a, 'get', '/api/financial-years')).toBe(200);              // still sees the years
    expect(await FinancialYear.count()).toBe(0);
    expect(await status(owner, 'post', '/api/financial-years', year(2032))).toBe(201);
    // a plain user is still decided by the screen's own "create" permission
    const clerk = await User.create({ username: 'clerk_y', password: 'x', role: 'user', permissions: { financial_years: ['view', 'create'] } });
    expect(await status(clerk, 'post', '/api/financial-years', year(2033))).toBe(201);
    const viewer = await User.create({ username: 'viewer_y', password: 'x', role: 'user', permissions: { financial_years: ['view'] } });
    expect(await status(viewer, 'post', '/api/financial-years', year(2034))).toBe(403);
  });
  test('closing and re-opening a year', async () => {
    const a = await mkAdmin('no_close', ['year_close']);
    expect(await status(a, 'post', '/api/financial-years/1/close', {})).toBe(403);
    expect(await status(a, 'post', '/api/financial-years/1/reopen')).toBe(403);
    expect(await status(owner, 'post', '/api/financial-years/999/reopen')).not.toBe(403);
  });
  test('editing a closed year', async () => {
    const y = await FinancialYear.create({ name: '2020', start_date: '2020-01-01', end_date: '2020-12-31', is_closed: true });
    const a = await mkAdmin('no_edit_closed', ['year_edit_closed']);
    expect(await status(a, 'put', `/api/financial-years/${y.id}`, { name: '2020x' })).toBe(403);
    expect(await status(owner, 'put', `/api/financial-years/${y.id}`, { name: '2020x' })).toBe(200);
  });
});

describe('what is saved for an account', () => {
  test('an admin keeps only valid denied powers; other accounts keep none', async () => {
    let r = await request(app).post('/api/users').set(as(owner)).send({ username: 'a1', password: 'abcdef123', role: 'admin', permissions: { admin_deny: ['wipe', 'nonsense', 'wipe'], customers: ['view'] } });
    expect(r.status).toBe(201);
    expect(r.body.permissions).toEqual({ admin_deny: ['wipe'] });
    r = await request(app).post('/api/users').set(as(owner)).send({ username: 'u1', password: 'abcdef123', role: 'user', permissions: { admin_deny: ['wipe'], customers: ['view'] } });
    expect(r.body.permissions).toEqual({ customers: ['view'] });
  });
});

describe('the rules that keep the system manageable', () => {
  test('the last admin who can manage users cannot lose that, be switched off or be deleted', async () => {
    const other = await mkAdmin('other_p', ['users']);                 // an admin without the users power does not count
    expect(await status(owner, 'put', `/api/users/${owner.id}`, { permissions: { admin_deny: ['users'] } })).toBe(400); // own powers
    expect(await status(other, 'put', `/api/users/${owner.id}`, { is_active: false })).toBe(403);                      // and "other" cannot reach it anyway
    const second = await mkAdmin('second_p');
    expect(await status(owner, 'put', `/api/users/${second.id}`, { permissions: { admin_deny: ['users'] } })).toBe(200); // fine while owner remains
    const third = await mkAdmin('third_p');
    expect(await status(second, 'put', `/api/users/${owner.id}`, { is_active: false })).toBe(403);   // second now lacks users: no access at all
    expect(await status(third, 'delete', `/api/users/${owner.id}`)).toBe(200);                       // two owners (owner, third): one may remove the other
    expect(await status(third, 'delete', `/api/users/${third.id}`)).toBe(400);                       // not oneself
  });

  test('nobody changes their own admin powers', async () => {
    const a = await mkAdmin('self_p', ['wipe']);
    expect(await status(a, 'put', `/api/users/${a.id}`, { permissions: {} })).toBe(400);
    expect(await status(a, 'put', `/api/users/${a.id}`, { permissions: { admin_deny: ['wipe', 'backup'] } })).toBe(400);
  });

  test('a restricted admin manages only accounts with no more power than their own', async () => {
    const mid = await mkAdmin('mid_p', ['wipe', 'backup']);           // keeps users
    // cannot create a fuller admin
    expect(await status(mid, 'post', '/api/users', { username: 'full', password: 'abcdef123', role: 'admin', permissions: {} })).toBe(403);
    expect(await status(mid, 'post', '/api/users', { username: 'same', password: 'abcdef123', role: 'admin', permissions: { admin_deny: ['wipe', 'backup', 'year_close'] } })).toBe(201);
    // cannot touch (edit or delete) a fuller admin, the owner included
    expect(await status(mid, 'put', `/api/users/${owner.id}`, { is_active: false })).toBe(403);
    expect(await status(mid, 'delete', `/api/users/${owner.id}`)).toBe(403);
    // cannot promote an account beyond themselves
    const weak = await mkAdmin('weak_p', ['wipe', 'backup', 'year_close']);
    expect(await status(mid, 'put', `/api/users/${weak.id}`, { permissions: { admin_deny: [] } })).toBe(403);
    expect(await status(mid, 'put', `/api/users/${weak.id}`, { permissions: { admin_deny: ['wipe', 'backup'] } })).toBe(200);
    // ordinary users are theirs to manage
    expect(await status(mid, 'post', '/api/users', { username: 'plain', password: 'abcdef123', role: 'user', permissions: { customers: ['view'] } })).toBe(201);
  });
});

describe('a restricted admin keeps everything else', () => {
  test('even with all seven taken away, the screens and the tools stay', async () => {
    const a = await mkAdmin('bare_p', ALL);
    expect(await status(a, 'get', '/api/customers')).toBe(200);
    expect(await status(a, 'get', '/api/audit-logs')).toBe(200);
    expect(await status(a, 'get', '/api/integrity')).toBe(200);
    expect(await status(a, 'put', '/api/settings', { opt_auto_tax: '0' })).toBe(200);
    expect(await status(a, 'get', '/api/users')).toBe(403);
  });
});
