const { createQueue, BUSY } = require('../../utils/writeTransaction');
const { describeError, errorStatus, CONFLICT } = require('../../utils/errors');

const tick = () => new Promise(r => setImmediate(r));

describe('saves take turns', () => {
  test('one at a time, in the order they arrived', async () => {
    const take = createQueue();
    const log = [];
    const job = async (n) => { const release = await take(); log.push(`start ${n}`); await tick(); log.push(`end ${n}`); release(); };
    await Promise.all([job(1), job(2), job(3)]);
    expect(log).toEqual(['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
  });

  test('releasing twice does not let two run together', async () => {
    const take = createQueue();
    const first = await take();
    let second = false, third = false;
    const b = take().then((r) => { second = true; return r; });
    take().then(() => { third = true; });
    first(); first();
    await b; await tick();
    expect([second, third]).toEqual([true, false]);
  });

  test('waiting too long is answered "busy" and the queue carries on', async () => {
    const take = createQueue({ maxWaitMs: 20 });
    const release = await take();
    await expect(take()).rejects.toMatchObject({ message: BUSY, status: 503 });
    release();
    (await take())();
  });

  test('a save that never ends does not stop the others for ever', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const take = createQueue({ maxHoldMs: 20, maxWaitMs: 2000 });
    await take();                     // never released
    (await take())();
    expect(console.error).toHaveBeenCalled();
    console.error.mockRestore();
  });
});

describe('a lock conflict that still happens', () => {
  test.each(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'])('%s is explained and answered 409', (code) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const err = { name: 'SequelizeDatabaseError', parent: { code }, message: 'x' };
    expect([errorStatus(err), describeError(err)]).toEqual([409, CONFLICT]);
    console.error.mockRestore();
  });
});
