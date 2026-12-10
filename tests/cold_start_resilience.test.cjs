const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function createAuthFixture() {
  const values = new Map();
  const requests = [];
  const context = vm.createContext({
    console,
    AbortController,
    AbortSignal,
    setTimeout: (fn, ms) => { if (ms < 10000) { Promise.resolve().then(fn); } return ms || 1; },
    clearTimeout: () => {},
    window: {
      location: {
        pathname: '/frontend/user/index.html',
        protocol: 'https:',
        hostname: 'nyay-setu-4aik.onrender.com',
        port: '',
        hash: '',
      },
    },
    localStorage: {
      getItem: (k) => values.get(k) || null,
      setItem: (k, v) => values.set(k, v),
      removeItem: (k) => values.delete(k),
    },
    Utils: { generateId: () => 'id-1', showToast: () => {} },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { status: 200, ok: true, text: async () => '{}' };
    },
  });
  vm.runInContext(
    fs.readFileSync('frontend/shared/js/auth.js', 'utf8') + '\nthis.AuthManager = AuthManager;',
    context
  );
  return { context, auth: context.AuthManager, requests };
}

test('AuthManager recovers cleanly from Render 502/503 HTML cold-start responses without SyntaxError', async () => {
  const f = createAuthFixture();
  f.auth.setSession({ id: 'u1', role: 'user' }, 's0');

  let calls = 0;
  f.context.fetch = async (url) => {
    f.requests.push({ url });
    calls += 1;
    if (calls === 1) {
      return { status: 502, ok: false, text: async () => '<html><body>502 Bad Gateway</body></html>' };
    }
    return {
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ user: { id: 'u1', role: 'user' }, sessionId: 's1' }),
    };
  };

  const user = await f.auth.refreshSession();
  assert.equal(user.id, 'u1');
  assert.equal(f.auth.getSession().sessionId, 's1');
  assert.equal(calls, 2);

  let authCalls = 0;
  f.context.fetch = async () => {
    authCalls += 1;
    return { status: 503, ok: false, text: async () => '<html>Service Waking Up</html>' };
  };
  const failed = await f.auth.authRequest('/api/auth/login', { identifier: 'a@b.c', password: 'pw' });
  assert.equal(authCalls, 3);
  assert.match(failed.data.error, /waking up/i);

  f.context.fetch = async (url) => {
    f.requests.push({ url });
    return { status: 200, ok: true, text: async () => '{"status":"online"}' };
  };
  const reqBeforeWarm = f.requests.length;
  await f.auth.warmBackend();
  await f.auth.warmBackend();
  assert.equal(f.requests.length - reqBeforeWarm, 1);
});

test('AssistantThreads retries non-JSON 502 cold starts once and avoids retrying JSON 503 cooldowns', async () => {
  const local = new Map();
  const calls = [];
  const ctx = vm.createContext({
    console,
    AbortController,
    AuthManager: { getSession: () => ({ id: 'user-1' }), getApiUrl: (p) => p },
    localStorage: { getItem: (k) => local.get(k) || null, setItem: (k, v) => local.set(k, v) },
    setTimeout: (fn, ms) => { if (ms < 10000) { Promise.resolve().then(fn); } return ms || 1; },
    clearTimeout: () => {},
    Event: function () {},
    window: { dispatchEvent() {} },
    fetch: async (url) => {
      calls.push(url);
      if (calls.length === 1) {
        return { ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, message: 'Legal reply ready' }) };
    },
  });
  vm.runInContext(
    fs.readFileSync('frontend/shared/js/assistant_threads.js', 'utf8') + '\nthis.store = AssistantThreads;',
    ctx
  );

  const recovered = await ctx.store.api('chat', { message: 'help' });
  assert.equal(recovered.message, 'Legal reply ready');
  assert.equal(calls.length, 2);

  calls.length = 0;
  ctx.fetch = async (url) => {
    calls.push(url);
    return {
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ ok: false, error: 'Cooldown', retry_after: 9, retryable: true }),
    };
  };
  await assert.rejects(
    ctx.store.api('court', { summary: 'facts' }),
    (err) => err.message === 'Cooldown' && err.retryAfter === 9 && err.retryable === true
  );
  assert.equal(calls.length, 1);

  calls.length = 0;
  ctx.fetch = async (url) => {
    calls.push(url);
    return { ok: false, status: 503, text: async () => '<html>Booting</html>' };
  };
  await assert.rejects(
    ctx.store.api('chat', { message: 'hi' }),
    (err) => /waking up/i.test(err.message) && err.retryable === true
  );
  assert.equal(calls.length, 2);

  calls.length = 0;
  ctx.fetch = async (url) => {
    calls.push(url);
    if (calls.length === 1) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, message: 'Recovered after socket reset' }) };
  };
  const netRecovered = await ctx.store.api('chat', { message: 'hello' });
  assert.equal(netRecovered.message, 'Recovered after socket reset');
  assert.equal(calls.length, 2);

  calls.length = 0;
  ctx.fetch = async (url) => { calls.push(url); throw new TypeError('Failed to fetch'); };
  await assert.rejects(
    ctx.store.api('chat', { message: 'hello' }),
    (err) => !/Failed to fetch/.test(err.message) && /Connection interrupted/i.test(err.message)
  );
  assert.equal(calls.length, 2);
});

test('advocate_storage retries Failed to fetch / 502 cleanly without exposing raw Failed to fetch', async () => {
  const local = new Map();
  const calls = [];
  const ctx = vm.createContext({
    console,
    AbortController,
    AbortSignal,
    AuthManager: { getSession: () => ({ id: 'adv-1' }), getApiUrl: (p) => p, warmBackend() {} },
    localStorage: { getItem: (k) => local.get(k) || null, setItem: (k, v) => local.set(k, v) },
    setTimeout: (fn, ms) => { if (ms < 10000) { Promise.resolve().then(fn); } return ms || 1; },
    clearTimeout: () => {},
    Event: function () {},
    window: { addEventListener() {}, dispatchEvent() {} },
    fetch: async (url) => {
      calls.push(url);
      if (calls.length === 1) throw new TypeError('Failed to fetch');
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, message: 'Advocate analysis ready' }) };
    },
  });
  vm.runInContext(
    fs.readFileSync('frontend/shared/js/assistant_threads.js', 'utf8') + '\n' +
    fs.readFileSync('frontend/lawyer/js/advocate_storage.js', 'utf8') + '\nthis.store = AssistantThreads;',
    ctx
  );
  const res = await ctx.store.api('chat', { message: 'NDPS bail brief' });
  assert.equal(res.message, 'Advocate analysis ready');
  assert.equal(calls.length, 2);
});

test('hostedStore retries transient idle MySQL connection drops cleanly and respects conflicts', async () => {
  const dbServicePath = require.resolve('../backend/src/services/dbService');
  const hostedStorePath = require.resolve('../backend/src/services/hostedStore');
  const prevDb = require.cache[dbServicePath];
  const prevStore = require.cache[hostedStorePath];

  let rev = 1;
  let attempts = 0;
  const fakePool = {
    async query(sql, params) {
      const text = typeof sql === 'string' ? sql : sql.sql;
      if (text.startsWith('CREATE TABLE')) return [[]];
      if (text.startsWith('SELECT revision,payload')) return [[{ revision: rev, payload: '{"users":[]}' }]];
      if (text.startsWith('SELECT revision FROM')) return [[{ revision: rev }]];
      if (text.startsWith('UPDATE hosted_app_state')) {
        attempts += 1;
        if (attempts === 1) {
          const err = new Error('Connection lost: The server closed the connection.');
          err.code = 'PROTOCOL_CONNECTION_LOST';
          throw err;
        }
        rev += 1;
        return [{ affectedRows: 1 }];
      }
      return [[{ 1: 1 }]];
    },
  };

  try {
    delete require.cache[hostedStorePath];
    require.cache[dbServicePath] = {
      id: dbServicePath,
      filename: dbServicePath,
      loaded: true,
      exports: { getMySQLPool: () => fakePool },
    };
    const store = require(hostedStorePath);
    const loaded = await store.initialize();
    assert.deepEqual(loaded, { users: [] });
    await store.save('{"users":[{"id":"u1"}]}');
    assert.equal(attempts, 2);
    assert.equal(rev, 2);
    await store.health();
  } finally {
    if (prevDb) require.cache[dbServicePath] = prevDb;
    else delete require.cache[dbServicePath];
    if (prevStore) require.cache[hostedStorePath] = prevStore;
    else delete require.cache[hostedStorePath];
  }
});
