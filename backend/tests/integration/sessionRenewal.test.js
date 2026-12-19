// A session in use is renewed under the person's hands (X-Refreshed-Token), up to an absolute limit.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const { refreshedToken } = require('../../middleware/auth');
const { sequelize, User } = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');

const SECRET = process.env.JWT_SECRET || 'secret';
const now = () => Math.floor(Date.now() / 1000);
let user;

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => { await truncateAll(); user = await User.create({ username: 'u_sr', password: 'x', role: 'admin' }); });

// a token signed at `iat`, living `life` seconds, from a sign-in at `authAt`
const tokenAt = (iat, life, authAt) => jwt.sign({ id: user.id, username: user.username, role: user.role, iat, ...(authAt ? { auth_at: authAt } : {}) }, SECRET, { expiresIn: life });
const me = (token) => request(app).get('/api/customers').set({ Authorization: `Bearer ${token}` });

describe('sliding session', () => {
  test('a token with more than half of its life left is not replaced', async () => {
    const res = await me(tokenAt(now() - 60, 12 * 3600));
    expect(res.status).toBe(200);
    expect(res.headers['x-refreshed-token']).toBeUndefined();
  });

  test('a token past half of its life is replaced by a fresh one for the same person', async () => {
    const res = await me(tokenAt(now() - 8 * 3600, 12 * 3600));
    expect(res.status).toBe(200);
    const fresh = res.headers['x-refreshed-token'];
    expect(fresh).toBeTruthy();
    const d = jwt.verify(fresh, SECRET);
    expect(d.id).toBe(user.id);
    expect(d.exp - d.iat).toBe(12 * 3600);
    expect(d.exp - now()).toBeGreaterThan(11 * 3600);       // a whole new window
    // and it works
    expect((await me(fresh)).status).toBe(200);
  });

  test('the sign-in time is carried along, and past the absolute limit nothing is renewed', () => {
    const fresh = jwt.verify(refreshedToken({ iat: now() - 8 * 3600, exp: now() + 4 * 3600, auth_at: now() - 100 * 3600 }, user), SECRET);
    expect(fresh.auth_at).toBe(now() - 100 * 3600);
    expect(refreshedToken({ iat: now() - 8 * 3600, exp: now() + 4 * 3600, auth_at: now() - 200 * 3600 }, user)).toBeNull();   // > 168 h
    expect(refreshedToken({ iat: now() - 8 * 3600, exp: now() + 4 * 3600 }, user)).not.toBeNull();                              // an old token without auth_at
  });

  test('an expired token is refused, never renewed', async () => {
    const res = await me(tokenAt(now() - 13 * 3600, 12 * 3600));
    expect(res.status).toBe(401);
    expect(res.headers['x-refreshed-token']).toBeUndefined();
  });

  test('a password change still ends the old sessions (a renewed token is newer than it)', async () => {
    const old = tokenAt(now() - 8 * 3600, 12 * 3600);
    await user.update({ password_changed_at: new Date() });
    expect((await me(old)).status).toBe(401);
  });

  test('the sign-in token carries its start', async () => {
    const bcrypt = require('bcryptjs');
    await user.update({ password: await bcrypt.hash('abcdef123', 10) });
    const res = await request(app).post('/api/auth/login').send({ username: 'u_sr', password: 'abcdef123' });
    expect(res.status).toBe(200);
    const d = jwt.decode(res.body.token);
    expect(Math.abs(d.auth_at - now())).toBeLessThan(10);
  });
});
