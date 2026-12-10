const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(portal) {
  const local = new Map(), renders = [], calls = [];
  let configuration, host;
  const makeHost = () => ({ isConnected: true, replaceChildren() {}, getBoundingClientRect: () => ({ width: 360 }) });
  host = makeHost();
  const id = {
    initialize: value => { configuration = value; },
    renderButton: (element, options) => renders.push({ element, options }),
    prompt: () => { throw new Error('Explicit sign-in must not depend on optional One Tap'); }
  };
  const context = vm.createContext({ console, AbortController, AbortSignal, setTimeout, clearTimeout,
    window: { google: { accounts: { id } }, location: { pathname: '/frontend/' + portal + '/index.html' } },
    document: { getElementById: () => host },
    localStorage: { getItem: key => local.get(key), setItem: (key, value) => local.set(key, value), removeItem: key => local.delete(key) },
    fetch: async () => ({ ok: true, json: async () => ({ googleClientId: 'synthetic-client' }) })
  });
  vm.runInContext(fs.readFileSync('frontend/shared/js/auth.js', 'utf8') + '\nthis.auth = AuthManager;', context);
  context.auth.handleGoogleSignIn = (...args) => calls.push(args);
  return { auth: context.auth, context, renders, calls, config: () => configuration, replaceHost: () => { host.isConnected = false; host = makeHost(); } };
}

test('both portals render the explicit Google chooser without auto-selecting an account or requiring One Tap', async () => {
  for (const portal of ['user', 'lawyer']) {
    const f = fixture(portal);
    await f.auth.mountGoogleSignIn();
    assert.equal(f.renders.length, 1);
    assert.equal(f.renders[0].options.text, 'continue_with');
    assert.equal(f.config().ux_mode, 'popup');
    assert.equal(f.config().auto_select, false);
    assert.equal(f.config().button_auto_select, false);
    assert.equal(f.config().use_fedcm_for_button, false);
    const credential = { credential: 'synthetic-response-not-an-actual-token' };
    f.config().callback(credential);
    assert.equal(f.calls[0][0], credential);
    assert.equal(f.calls[0][1], portal);
    f.replaceHost();
    await f.auth.mountGoogleSignIn();
    assert.equal(f.renders.length, 2);
  }
});

test('an async Google configuration response cannot render into a departed page', async () => {
  const f = fixture('user');
  let resolve;
  f.context.fetch = () => new Promise(done => { resolve = done; });
  const pending = f.auth.mountGoogleSignIn();
  f.replaceHost();
  resolve({ ok: true, json: async () => ({ googleClientId: 'synthetic-client' }) });
  await pending;
  assert.equal(f.renders.length, 0);
});

test('Live Server 127.0.0.1:5501 uses the authorized localhost:3000 popup bridge and ignores untrusted messages', async () => {
  for (const portal of ['user', 'lawyer']) {
    const local = new Map();
    const listeners = new Map();
    const opened = [];
    const submitted = [];
    const children = [];
    const host = {
      isConnected: true,
      innerHTML: '',
      getBoundingClientRect: () => ({ width: 340 }),
      replaceChildren(...nodes) { children.length = 0; children.push(...nodes); }
    };
    const makeBtn = () => {
      const btnListeners = new Map();
      return {
        style: {},
        addEventListener: (ev, fn) => btnListeners.set(ev, fn),
        trigger: (ev) => btnListeners.get(ev)?.()
      };
    };
    const context = vm.createContext({
      console, AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval,
      window: {
        location: { protocol: 'http:', hostname: '127.0.0.1', port: '5501', origin: 'http://127.0.0.1:5501', pathname: `/frontend/${portal}/index.html` },
        screen: { width: 1280, height: 800 },
        open: (url, name, opts) => { opened.push({ url, name, opts }); return { closed: false }; },
        addEventListener: (ev, fn) => listeners.set(ev, fn),
        removeEventListener: (ev, fn) => { if (listeners.get(ev) === fn) listeners.delete(ev); }
      },
      document: {
        getElementById: (id) => id === 'google-signin' ? host : null,
        createElement: () => makeBtn()
      },
      localStorage: { getItem: k => local.get(k), setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k) },
      fetch: async () => ({ ok: true, json: async () => ({ googleClientId: 'synthetic-client' }) })
    });
    vm.runInContext(fs.readFileSync('frontend/shared/js/auth.js', 'utf8') + '\nthis.auth = AuthManager;', context);
    context.auth.handleGoogleSignIn = (cred, role) => submitted.push({ cred, role });

    await context.auth.mountGoogleSignIn();
    assert.equal(children.length, 1);
    children[0].trigger('click');
    assert.equal(opened.length, 1);
    const popupUrl = new URL(opened[0].url);
    assert.equal(popupUrl.origin, 'http://localhost:3000');
    assert.equal(popupUrl.pathname, '/api/auth/google/popup');
    assert.equal(popupUrl.searchParams.get('role'), portal);
    assert.equal(popupUrl.searchParams.get('opener'), 'http://127.0.0.1:5501');
    const nonce = popupUrl.searchParams.get('nonce');
    assert.ok(nonce);

    const onMessage = listeners.get('message');
    assert.ok(onMessage);
    // Untrusted origin or bad nonce must be ignored
    onMessage({ origin: 'https://evil.example', data: { type: 'nyay_google_credential', credential: 'bad', nonce } });
    onMessage({ origin: 'http://localhost:3000', data: { type: 'nyay_google_credential', credential: 'bad', nonce: 'wrong' } });
    assert.equal(submitted.length, 0);

    // Valid message from localhost:3000 with matching nonce must succeed
    onMessage({ origin: 'http://localhost:3000', data: { type: 'nyay_google_credential', credential: 'real-token', nonce } });
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].cred.credential, 'real-token');
    assert.equal(submitted[0].role, portal);
  }
});

test('public-config outage falls back to embedded client ID and script retry replaces failed script tags', async () => {
  const f = fixture('user');
  let removed = 0;
  let injected = null;
  const badScript = { dataset: { gsiFailed: '1' }, remove() { removed++; } };
  f.context.window.google = undefined;
  f.context.fetch = async () => { throw new Error('temporary 503'); };
  f.context.setInterval = setInterval;
  f.context.clearInterval = clearInterval;
  f.context.document.querySelector = () => badScript;
  f.context.document.createElement = () => {
    const s = { dataset: {}, listeners: {}, addEventListener(e, fn) { this.listeners[e] = fn; }, removeEventListener() {} };
    injected = s;
    return s;
  };
  f.context.document.head = {
    appendChild(s) {
      setTimeout(() => {
        f.context.window.google = { accounts: { id: {
          initialize: () => {},
          renderButton: (el, opts) => f.renders.push({ el, opts })
        } } };
        s.listeners.load?.();
      }, 10);
    }
  };
  await f.auth.mountGoogleSignIn();
  assert.equal(removed, 1);
  assert.ok(injected);
  assert.equal(f.renders.length, 1);
});

test('both user and lawyer login & registration pages include Google sign-in mount points', () => {
  const userAuth = fs.readFileSync('frontend/user/js/auth_page.js', 'utf8');
  const lawyerAuth = fs.readFileSync('frontend/lawyer/js/auth_page.js', 'utf8');
  const lawyerReg = fs.readFileSync('frontend/lawyer/js/register_page.js', 'utf8');
  assert.equal((userAuth.match(/AuthManager\.googleButtonMarkup\(\)/g) || []).length, 2);
  assert.equal((lawyerAuth.match(/AuthManager\.googleButtonMarkup\(\)/g) || []).length, 1);
  assert.equal((lawyerReg.match(/AuthManager\.googleButtonMarkup\(\)/g) || []).length, 1);
});
