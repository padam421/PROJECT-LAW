const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
process.env.NODE_ENV = 'development';
process.env.DB_DISABLED = 'true';
process.env.DATA_DIR = path.resolve('.tmp-test', 'google-auth-' + process.pid);
process.env.UPLOADS_DIR = path.join(process.env.DATA_DIR, 'uploads');
process.env.JWT_SECRET = 'synthetic-google-auth-regression-secret';
process.env.GOOGLE_CLIENT_ID = 'synthetic-client-id';
process.env.BCRYPT_ROUNDS = '4';
const db = require('../backend/src/config/dbConfig');
const auth = require('../backend/src/services/authService');
const DbService = require('../backend/src/services/dbService');
const req = { headers: {}, get: () => '', ip: '127.0.0.1' };
test('verified Google accounts can switch workspaces without claiming another identity or role', async () => {
  const profile = { sub: 'synthetic-subject', email: 'google@example.invalid', email_verified: true, name: 'Synthetic User' };
  const first = await auth.loginGoogle(profile, 'user', req);
  assert.equal(first.ok, true);
  assert.ok(first.token);
  assert.equal(db.get().sessions.find(s => s.id === first.sessionId).userId, first.user.id);
  const repeated = await auth.loginGoogle(profile, 'user', req);
  assert.equal(repeated.user.id, first.user.id);
  assert.equal((await auth.loginGoogle({ ...profile, sub: 'different-subject' }, 'user', req)).code, 409);
  const switched = await auth.loginGoogle(profile, 'lawyer', req);
  assert.equal(switched.ok, true);
  assert.equal(switched.user.id, first.user.id);
  assert.equal(switched.user.role, 'user');
  db.get().users.find(u => u.id === first.user.id).accountStatus = 'suspended';
  assert.equal((await auth.loginGoogle(profile, 'user', req)).code, 403);
});
test('verified Gmail links an existing password/admin account without replacing its identity, password or permissions', async () => {
  const existing = { id: 'existing-owner', email: 'synthetic-owner@gmail.com', role: 'admin',
    passwordHash: 'existing-bcrypt-hash', accountStatus: 'active', isVerified: true,
    fullName: 'Existing Owner', verificationStatus: 'not_applicable' };
  await DbService.createUser(existing);
  db.workspaceFor(existing.id).cases = [{ id: 'private-existing-case' }];
  const profile = { sub: 'synthetic-owner-sub', email: 'Synthetic-Owner@gmail.com', email_verified: true, name: 'Google Name' };
  for (const portal of ['user', 'lawyer']) {
    const result = await auth.loginGoogle(profile, portal, req);
    assert.equal(result.ok, true);
    assert.equal(result.user.id, existing.id);
    assert.equal(result.user.role, 'admin');
    assert.equal(result.user.fullName, 'Existing Owner');
    assert.equal(result.user.verificationStatus, 'not_applicable');
    assert.equal(db.get().sessions.find(s => s.id === result.sessionId).userId, existing.id);
  }
  const stored = db.get().users.find(u => u.id === existing.id);
  assert.equal(stored.passwordHash, existing.passwordHash);
  assert.equal(stored.googleSubject, profile.sub);
  assert.equal(stored.isGoogleAuth, true);
  assert.equal(stored.googleName, 'Google Name');
  assert.equal(db.get().users.filter(u => u.email.toLowerCase() === existing.email).length, 1);
  assert.deepEqual(db.workspaceFor(existing.id).cases, [{ id: 'private-existing-case' }]);
  // Re-open persisted state in a fresh process, as happens on a hosted restart.
  db.flushNow();
  const child = require('node:child_process').spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const db = require('./backend/src/config/dbConfig');
    const user = db.get().users.find(u => u.id === 'existing-owner');
    assert.equal(user.googleSubject, 'synthetic-owner-sub');
    assert.equal(user.passwordHash, 'existing-bcrypt-hash');
    assert.equal(user.role, 'admin');
    assert.equal(user.isGoogleAuth, true);
    assert.equal(db.workspaceFor(user.id).cases[0].id, 'private-existing-case');
  `], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
});
test('Google supplies the real name for a provisioned Verification Desk account', async () => {
  await DbService.createUser({ id: 'named-owner', email: 'synthetic-named-owner@gmail.com', role: 'admin',
    fullName: 'Verification Desk', passwordHash: 'preserved', accountStatus: 'active', isVerified: true });
  const result = await auth.loginGoogle({ sub: 'named-owner-sub', email: 'synthetic-named-owner@gmail.com',
    name: 'Synthetic Person', email_verified: true }, 'user', req);
  assert.equal(result.ok, true);
  assert.equal(result.user.fullName, 'Synthetic Person');
  assert.equal(result.user.googleName, 'Synthetic Person');
  assert.equal(result.user.role, 'admin');
});
test('Google subject remains the identity when a Workspace address changes', async () => {
  const original = { sub: 'workspace-sub', email: 'original@example.invalid', email_verified: true, hd: 'example.invalid' };
  const first = await auth.loginGoogle(original, 'lawyer', req);
  const changed = await auth.loginGoogle({ ...original, email: 'renamed@example.invalid' }, 'user', req);
  assert.equal(changed.ok, true);
  assert.equal(changed.user.id, first.user.id);
  assert.equal(changed.user.role, 'lawyer');
});
test('unverified claims, non-authoritative emails and different Google subjects cannot take over existing accounts', async () => {
  const existing = { id: 'third-party-owner', email: 'owner@third-party.invalid', role: 'user', passwordHash: 'preserved-hash', accountStatus: 'active' };
  await DbService.createUser(existing);
  const profile = { sub: 'third-party-sub', email: existing.email, email_verified: true };
  const count = db.get().sessions.length;
  assert.equal((await auth.loginGoogle({ ...profile, email_verified: false }, 'user', req)).ok, false);
  assert.equal((await auth.loginGoogle(profile, 'user', req)).code, 409);
  assert.equal((await auth.loginGoogle(profile, 'admin', req)).ok, false);
  assert.equal(db.get().sessions.length, count);
  assert.equal(db.get().users.find(u => u.id === existing.id).googleSubject, undefined);
  const linked = await auth.loginGoogle({ ...profile, hd: 'third-party.invalid' }, 'lawyer', req);
  assert.equal(linked.ok, true);
  assert.equal(linked.user.role, 'user');
  assert.equal((await auth.loginGoogle({ ...profile, sub: 'impostor-sub', hd: 'third-party.invalid' }, 'user', req)).code, 409);
  db.get().users.find(u => u.id === existing.id).accountStatus = 'suspended';
  assert.equal((await auth.loginGoogle({ ...profile, hd: 'third-party.invalid' }, 'lawyer', req)).code, 403);
});
test('a browser-decoded forged JWT cannot create a backend session', async () => {
  const controller = require('../backend/src/controllers/authController');
  let status, result;
  const res = { status(code) { status = code; return this; }, json(data) { result = data; return this; } };
  const count = db.get().sessions.length;
  await controller.googleLogin({ body: { credential: 'not-a-signed-google-token', role: 'user' } }, res);
  assert.equal(status, 401);
  assert.ok(result.error);
  assert.equal(db.get().sessions.length, count);
});

test('local production-mode server allows Live Server CORS/cookies and validates Google popup bridge', () => {
  const { spawnSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..');
  const script = `
    const assert = require('node:assert/strict');
    const path = require('node:path');
    process.env.NODE_ENV = 'production';
    process.env.DB_DISABLED = 'true';
    process.env.STATE_STORE = '';
    process.env.JWT_SECRET = 'synthetic-local-prod-test-secret-with-32-chars';
    process.env.ADMIN_PASSWORD = 'synthetic-admin-password';
    process.env.BREVO_API_KEY = 'synthetic-brevo-key';
    process.env.GOOGLE_CLIENT_ID = 'synthetic-client-id.apps.googleusercontent.com';
    process.env.APP_BASE_URL = 'http://localhost:3000';
    process.env.DATA_DIR = path.resolve('.tmp-test', 'google-local-prod-' + process.pid);
    process.env.UPLOADS_DIR = path.join(process.env.DATA_DIR, 'uploads');
    const envConfig = require('./backend/src/config/envConfig');
    assert.equal(envConfig.cookie.secure, false);
    const db = require('./backend/src/config/dbConfig');
    const app = require('./backend/src/app');
    (async () => {
      await db.initialize();
      const server = app.listen(0, '127.0.0.1');
      await new Promise(r => server.once('listening', r));
      const base = 'http://127.0.0.1:' + server.address().port;
      try {
        const cfg = await fetch(base + '/api/public-config', { headers: { Origin: 'http://127.0.0.1:5501' } });
        assert.equal(cfg.status, 200);
        assert.equal(cfg.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5501');
        assert.equal((await cfg.json()).googleClientId, 'synthetic-client-id.apps.googleusercontent.com');

        const postAllowed = await fetch(base + '/api/auth/google', {
          method: 'POST',
          headers: { Origin: 'http://127.0.0.1:5501', 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: 'invalid-jwt', role: 'user' })
        });
        assert.equal(postAllowed.status, 401);

        const postBlocked = await fetch(base + '/api/auth/google', {
          method: 'POST',
          headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: 'invalid-jwt', role: 'user' })
        });
        assert.equal(postBlocked.status, 403);

        const popupOk = await fetch(base + '/api/auth/google/popup?role=lawyer&opener=' + encodeURIComponent('http://127.0.0.1:5501') + '&nonce=abc12345');
        assert.equal(popupOk.status, 200);
        assert.equal(popupOk.headers.get('cross-origin-opener-policy'), 'unsafe-none');
        const html = await popupOk.text();
        assert.match(html, /Advocate Portal/);
        assert.ok(html.includes('"http://127.0.0.1:5501"'));

        const popupUntrusted = await fetch(base + '/api/auth/google/popup?role=user&opener=' + encodeURIComponent('https://evil.example') + '&nonce=abc12345');
        const badHtml = await popupUntrusted.text();
        assert.match(badHtml, /openerOrigin = ""/);
      } finally {
        await new Promise(r => server.close(r));
      }
    })().catch(e => { console.error(e); process.exitCode = 1; });
  `;
  const res = spawnSync(process.execPath, ['-e', script], { cwd: root, encoding: 'utf8', timeout: 20000 });
  assert.equal(res.status, 0, res.stdout + res.stderr);
});
