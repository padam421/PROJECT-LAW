/* ============================================================
   Nyay Setu — AUTH CONTROLLER
   authController.js — Registration (initiate → OTP → complete),
   login with email OTP 2FA, sessions (HttpOnly cookie), devices,
   incidents, password management.
   ============================================================ */

const authService = require('../services/authService');
const DbService = require('../services/dbService');
const db = require('../config/dbConfig');
const bcrypt = require('bcryptjs');
const { validateBody, validatePassword, validateEmail } = require('../utils/helpers');

let _googleClient = null;
function getGoogleOAuthClient() {
  if (!_googleClient) {
    const { OAuth2Client } = require('google-auth-library');
    _googleClient = new OAuth2Client();
    _googleClient.transporter.defaults = { ..._googleClient.transporter.defaults, timeout: 10000 };
  }
  return _googleClient;
}

async function verifyGoogleCredential(credential, audience) {
  const client = getGoogleOAuthClient();
  const isTransient = (err) => {
    const code = err?.code || err?.cause?.code || '';
    const msg = String(err?.message || '').toLowerCase();
    return ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND'].includes(code) ||
      msg.includes('timeout') || msg.includes('network') || msg.includes('socket');
  };
  try {
    return await client.verifyIdToken({ idToken: credential, audience });
  } catch (err) {
    if (!isTransient(err)) throw err;
    return await client.verifyIdToken({ idToken: credential, audience });
  }
}

exports.googleLogin = async (req, res) => {
  const { credential, role = 'user' } = req.body || {};
  if (!['user', 'lawyer'].includes(role) || typeof credential !== 'string' || credential.length > 10000 || !credential) {
    return res.status(400).json({ error: 'Provide a valid Google credential and portal.' });
  }
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'Google sign-in is not configured. Use email and password.' });
  let profile;
  try {
    const ticket = await verifyGoogleCredential(credential, process.env.GOOGLE_CLIENT_ID);
    profile = ticket.getPayload();
    if (!profile?.sub || !profile.email || profile.email_verified !== true) throw new Error('Unverified identity');
  } catch (_) { return res.status(401).json({ error: 'Google could not verify this sign-in. Retry or use email and password.' }); }
  try {
    const result = await authService.loginGoogle(profile, role, req);
    if (!result.ok) return res.status(result.code).json({ error: result.error });
    authService.setAuthCookie(res, result.token);
    res.json({ ok: true, user: result.user, sessionId: result.sessionId });
  } catch (err) {
    console.error('[authController] googleLogin save error:', err && err.message);
    res.status(503).json({ error: 'Sign-in could not be saved. Please retry.' });
  }
};

exports.googlePopupBridge = (req, res) => {
  const role = req.query.role === 'lawyer' ? 'lawyer' : 'user';
  const rawOpener = String(req.query.opener || '').trim();
  const rawNonce = String(req.query.nonce || '').trim();
  const nonce = /^[A-Za-z0-9_-]{8,64}$/.test(rawNonce) ? rawNonce : '';
  const clientId = process.env.GOOGLE_CLIENT_ID || '';

  let openerOrigin = '';
  try {
    const u = new URL(rawOpener);
    if (/^(localhost|127\.0\.0\.1)$/i.test(u.hostname) && /^https?:$/i.test(u.protocol)) {
      openerOrigin = u.origin;
    }
  } catch (_) {
    openerOrigin = '';
  }

  res.set('Cross-Origin-Opener-Policy', 'unsafe-none');
  res.set('Cache-Control', 'no-store');
  res.set('Content-Type', 'text/html; charset=utf-8');

  const portalLabel = role === 'lawyer' ? 'Advocate Portal' : 'Citizen / Client Portal';
  const safeClientId = JSON.stringify(clientId);
  const safeOpenerOrigin = JSON.stringify(openerOrigin);
  const safeRole = JSON.stringify(role);
  const safeNonce = JSON.stringify(nonce);

  res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Continue with Google — Nyay Setu</title>
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: linear-gradient(135deg, #0f1923 0%, #1a2744 100%);
      color: #111827;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: #ffffff;
      border-radius: 20px;
      padding: 32px 26px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.32);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(13, 148, 136, 0.1);
      color: #0f766e;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 14px;
    }
    h1 { font-size: 1.25rem; font-weight: 700; color: #1a2744; margin-bottom: 8px; }
    p { font-size: 0.88rem; color: #4b5563; line-height: 1.5; margin-bottom: 22px; }
    #gsi-popup-btn { display: flex; justify-content: center; min-height: 44px; }
    .status { margin-top: 16px; font-size: 0.82rem; color: #6b7280; }
    .status.err { color: #dc2626; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">Nyay Setu &bull; ${portalLabel}</div>
    <h1>Sign in with Google</h1>
    <p>Choose your Google account below to sign in or create your Nyay Setu account.</p>
    <div id="gsi-popup-btn">Loading Google sign-in…</div>
    <div id="status" class="status"></div>
  </div>
  <script>
    (function () {
      const clientId = ${safeClientId};
      const openerOrigin = ${safeOpenerOrigin};
      const role = ${safeRole};
      const nonce = ${safeNonce};
      const host = document.getElementById('gsi-popup-btn');
      const statusEl = document.getElementById('status');

      if (!clientId) {
        host.textContent = '';
        statusEl.className = 'status err';
        statusEl.textContent = 'Google sign-in is not configured on the server.';
        return;
      }

      async function handleCredential(response) {
        if (!response || !response.credential) {
          statusEl.className = 'status err';
          statusEl.textContent = 'Google did not return a credential. Please retry.';
          return;
        }
        if (window.opener && !window.opener.closed && openerOrigin) {
          statusEl.textContent = 'Verified! Completing sign-in…';
          window.opener.postMessage({
            type: 'nyay_google_credential',
            credential: response.credential,
            role,
            nonce
          }, openerOrigin);
          setTimeout(() => window.close(), 120);
          return;
        }
        try {
          statusEl.textContent = 'Signing you in…';
          const res = await fetch('/api/auth/google', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ credential: response.credential, role })
          });
          const data = await res.json();
          if (!res.ok || !data.user) throw new Error(data.error || 'Sign-in failed');
          window.location.href = role === 'lawyer' ? '/frontend/lawyer/index.html#/dashboard' : '/frontend/user/index.html#/home';
        } catch (err) {
          statusEl.className = 'status err';
          statusEl.textContent = err.message || 'Sign-in failed. Please retry.';
        }
      }

      function mountButton() {
        if (!window.google || !window.google.accounts || !window.google.accounts.id) return false;
        window.google.accounts.id.initialize({
          client_id: clientId,
          ux_mode: 'popup',
          auto_select: false,
          button_auto_select: false,
          use_fedcm_for_button: false,
          callback: handleCredential
        });
        host.replaceChildren();
        window.google.accounts.id.renderButton(host, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          width: '320'
        });
        return true;
      }

      let attempts = 0;
      const timer = setInterval(() => {
        attempts += 1;
        if (mountButton()) {
          clearInterval(timer);
        } else if (attempts > 60) {
          clearInterval(timer);
          host.textContent = '';
          statusEl.className = 'status err';
          statusEl.textContent = 'Google sign-in could not load. Check your internet connection and reopen this window.';
        }
      }, 150);
    })();
  </script>
</body>
</html>`);
};

/* Schema for phase-2 profile completion (professional credentials) */
const profileSchema = {
  fullName: { required: true, label: 'Full legal name', maxLength: 120 },
  dob: { required: true, type: 'date', label: 'Date of birth' },
  gender: { required: true, enum: ['Male', 'Female', 'Other'], label: 'Gender' },
  phone: { required: true, type: 'phone', label: 'Mobile number' },
  address: { required: true, label: 'Address', maxLength: 250 },
  city: { required: true, label: 'City', maxLength: 80 },
  state: { required: true, label: 'State', maxLength: 80 },
  barCouncil: { required: true, type: 'bar', label: 'Bar Council Registration Number' },
  stateBarCouncil: { required: true, label: 'State Bar Council' },
  enrollmentDate: { required: true, type: 'date', label: 'Enrollment date' },
  qualification: { required: true, label: 'LLB qualification', maxLength: 160 },
  university: { required: true, label: 'University / college', maxLength: 200 },
  yearsOfPractice: { required: true, type: 'number', min: 0, max: 60, label: 'Years of practice' },
  practiceType: { required: true, label: 'Practice type' },
  primarySpecialization: { required: true, label: 'Primary specialization' }
};

/* ----------------------------------------------------------
   REGISTRATION — Phase 1: email + password → OTP email
   ---------------------------------------------------------- */
exports.registerInitiate = async (req, res) => {
  const { email, password, role } = req.body || {};
  if (!validateEmail(email)) {
    return res.status(400).json({
      error: 'Enter a valid email address.',
      fieldErrors: { email: 'Enter a valid email address' }
    });
  }
  if (!validatePassword(password)) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters and contain both letters and numbers.',
      fieldErrors: { password: 'At least 8 characters with letters and numbers' }
    });
  }

  const result = await authService.registerInitiate(email, password, req, role || 'user');
  if (!result.ok) {
    return res.status(result.code).json({
      error: result.error,
      fieldErrors: result.fieldErrors,
      reason: result.reason,
      retryAfterMs: result.retryAfterMs
    });
  }

  return res.json({
    status: 'otp_sent',
    challengeId: result.challengeId,
    email: result.email,
    maskedEmail: result.maskedEmail,
    expiresAt: result.expiresAt,
    resendAvailableAt: result.resendAvailableAt,
    reused: !!result.reused
  });
};

exports.startLawyerDemo = async (req, res) => {
  const result = await authService.startLawyerDemo(req);
  if (!result.ok) return res.status(result.code).json({ error: result.error });
  authService.setAuthCookie(res, result.token);
  res.json({ ok: true, demoMode: true, user: result.user, sessionId: result.sessionId });
};

/* ----------------------------------------------------------
   REGISTRATION — Phase 2: profile details after verification
   ---------------------------------------------------------- */
exports.registerComplete = async (req, res) => {
  const user = req.user;

  if (!user.isVerified && !user.demoMode) {
    return res.status(403).json({ error: 'Verify your email address before completing your profile.' });
  }
  if (user.registrationStage === 'complete') {
    return res.status(409).json({ error: 'Your profile is already complete.', code: 'already_complete' });
  }

  const isClient = user.role === 'user';
  if (!isClient && !user.demoMode) {
    const check = validateBody(profileSchema, req.body || {});
    if (!check.ok) {
      return res.status(400).json({ error: 'Please correct the highlighted fields.', fieldErrors: check.errors });
    }
  }

  const payload = { ...req.body };
  delete payload.profilePhotoData; // handled separately below

  if (typeof req.body.profilePhotoData === 'string' && req.body.profilePhotoData.length > 1_500_000) {
    return res.status(413).json({ error: 'Photo too large. Please choose an image under 1 MB.' });
  }

  const result = await authService.registerComplete(user, { ...payload, profilePhotoData: req.body.profilePhotoData });
  if (!result.ok) {
    return res.status(result.code).json({ error: result.error, fieldErrors: result.fieldErrors });
  }

  if (result.underInvestigation) {
    return res.status(202).json({
      status: 'under_investigation',
      message: 'Your registration was received, but this Bar Council registration is already linked to another verified advocate profile. Our investigation desk will contact you.'
    });
  }

  return res.json({
    status: 'profile_complete',
    lawyerId: result.lawyerId,
    message: 'Registration complete. Proceed to credential verification.',
    user: authService.publicUser(req.user)
  });
};

/* ----------------------------------------------------------
   LOGIN — credentials then direct login or email OTP 2FA
   ---------------------------------------------------------- */
exports.login = async (req, res) => {
  const { identifier, email, password, role } = req.body || {};
  const userIdentifier = email || identifier;
  if (!userIdentifier || !password) {
    return res.status(400).json({ error: 'Enter your registered email and password.' });
  }
  if (role != null && !['user', 'lawyer', 'admin'].includes(role)) {
    return res.status(400).json({ error: 'Choose a valid account portal.' });
  }
  const result = await authService.login(userIdentifier, password, req, role);
  if (!result.ok) {
    return res.status(result.code || 401).json({
      error: result.error,
      attemptsRemaining: result.attemptsRemaining,
      reason: result.reason,
      retryAfterMs: result.retryAfterMs
    });
  }

  // Direct login when verified and 2FA not required
  if (result.directLogin) {
    authService.setAuthCookie(res, result.token, result.rememberMe);
    return res.json({
      ok: true,
      directLogin: true,
      requires2FA: false,
      sessionId: result.sessionId,
      user: result.user
    });
  }

  return res.json({
    ok: true,
    requires2FA: true,
    challengeId: result.challengeId,
    email: result.email,
    maskedEmail: result.maskedEmail,
    maskedPhone: result.maskedPhone,
    isNewDevice: result.isNewDevice,
    expiresAt: result.expiresAt,
    resendAvailableAt: result.resendAvailableAt,
    emailNotVerified: !!result.emailNotVerified
  });
};

/* ----------------------------------------------------------
   OTP VERIFICATION — issues the HttpOnly session cookie
   ---------------------------------------------------------- */
exports.verifyOTP = async (req, res) => {
  const { challengeId, code, email, otp } = req.body || {};
  const inputCode = code || otp;
  if (!inputCode || !/^\d{6}$/.test(String(inputCode).trim())) {
    return res.status(400).json({ error: 'Enter the complete 6-digit verification code.' });
  }
  if (!challengeId && !email) {
    return res.status(400).json({ error: 'Email address or verification challenge ID is required.' });
  }

  const result = await authService.verifyOTP({ challengeId, email, code: inputCode }, req);
  if (!result.ok) {
    return res.status(result.code).json({
      error: result.error,
      attemptsRemaining: result.attemptsRemaining,
      locked: !!result.locked,
      expired: !!result.expired
    });
  }

  // JWT lives in an HttpOnly Secure cookie from here on.
  authService.setAuthCookie(res, result.token);

  return res.json({
    ok: true,
    message: 'Email verified successfully',
    sessionId: result.sessionId,
    purpose: result.purpose,
    requiresDeviceConfirmation: result.requiresDeviceConfirmation,
    needsProfileCompletion: result.needsProfileCompletion,
    user: result.user
  });
};

exports.resendOTP = async (req, res) => {
  const { challengeId, email } = req.body || {};
  if (!challengeId && !email) {
    return res.status(400).json({ error: 'Email address or verification challenge ID is required.' });
  }
  const result = await authService.resendOTP({ challengeId, email }, req);
  if (!result.ok) {
    return res.status(result.code).json({ error: result.error, reason: result.reason, retryAfterMs: result.retryAfterMs });
  }
  return res.json({
    ok: true,
    message: 'Verification code resent successfully',
    expiresAt: result.expiresAt,
    resendAvailableAt: result.resendAvailableAt
  });
};

/* ----------------------------------------------------------
   PASSWORD RESET
   ---------------------------------------------------------- */
exports.forgotPassword = async (req, res) => {
  const email = String((req.body || {}).email || '').trim();
  if (!validateEmail(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  const result = await authService.requestPasswordReset(email);
  return res.status(result.ok ? 200 : result.code).json(
    result.ok ? { message: result.message } : { error: result.error }
  );
};

exports.resetPassword = (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'Reset link is incomplete. Please use the link from your email.' });
  }
  const result = authService.resetPassword(token, newPassword);
  return res.status(result.ok ? 200 : result.code).json(
    result.ok ? { ok: true } : { error: result.error }
  );
};

/* ----------------------------------------------------------
   SESSION / ACCOUNT MANAGEMENT
   ---------------------------------------------------------- */
exports.confirmNewDevice = (req, res) => {
  const result = authService.confirmNewDevice(req.user.id, req);
  return res.status(result.ok ? 200 : result.code).json(result.ok ? { trusted: true } : { error: result.error });
};

exports.session = (req, res) => {
  res.json({ user: authService.publicUser(req.user), sessionId: req.session.id });
};

exports.logout = (req, res) => {
  authService.revokeSession(req.user.id, req.session.id);
  authService.logActivity('logout', 'Signed out', req.user, req);
  authService.clearAuthCookie(res); // clear the HttpOnly cookie server-side
  res.json({ ok: true });
};

exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const ok = await bcrypt.compare(String(currentPassword || ''), req.user.passwordHash);
  if (!ok) return res.status(401).json({ error: 'Your current password is incorrect.' });
  if (!validatePassword(newPassword)) {
    return res.status(400).json({ error: 'New password must be at least 8 characters with letters and numbers.' });
  }
  req.user.passwordHash = await bcrypt.hash(newPassword, 10);
  req.user.passwordChangeRequired = false;
  // Password change is the advertised recovery path for an incident lock —
  // completing it restores sensitive-action access immediately.
  req.user.sensitiveActionsLockedUntil = null;
  // Persist directly to MySQL users table
  await DbService.updateUserPassword(req.user.id, req.user.passwordHash).catch(err => {
    console.error('[authController] changePassword MySQL error:', err.message);
  });
  // Security best-practice: revoke every other session after a password change.
  const revoked = authService.revokeAllSessions(req.user.id, req.session.id);
  db.save();
  authService.notifyUser(req.user.id, 'security', 'Password Changed', 'Your password was changed. All other sessions were signed out.', '/settings/tab/security');
  res.json({ ok: true, revokedSessions: revoked, message: 'Password updated successfully and saved to database.' });
};

exports.updateProfile = async (req, res) => {
  try {
    const { fullName, phone, city, state } = req.body || {};
    if (fullName) req.user.fullName = String(fullName).trim();
    if (phone) {
      req.user.phone = String(phone).trim();
      req.user.phoneNormalized = req.user.phone;
    }
    if (city) req.user.city = String(city).trim();
    if (state) req.user.state = String(state).trim();

    // Persist to MySQL
    await DbService.updateUserProfile(req.user.id, {
      fullName: req.user.fullName,
      phone: req.user.phone,
      city: req.user.city,
      state: req.user.state
    });

    db.save();
    return res.json({
      success: true,
      message: 'Profile updated successfully and saved to database.',
      user: {
        id: req.user.id,
        fullName: req.user.fullName,
        email: req.user.email,
        phone: req.user.phone,
        city: req.user.city,
        state: req.user.state,
        role: req.user.role
      }
    });
  } catch (err) {
    console.error('[authController] updateProfile error:', err);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
};

exports.listDevices = (req, res) => {
  const devices = db.get().trustedDevices.filter(d => d.userId === req.user.id);
  res.json({ devices });
};

exports.revokeDevice = (req, res) => {
  const data = db.get();
  const before = data.trustedDevices.length;
  data.trustedDevices = data.trustedDevices.filter(d => !(d.id === req.params.deviceId && d.userId === req.user.id));
  db.save();
  if (data.trustedDevices.length === before) return res.status(404).json({ error: 'Device not found.' });
  authService.logActivity('device_revoked', `Trusted device revoked (${req.params.deviceId})`, req.user, req);
  res.json({ ok: true });
};

exports.listActivity = (req, res) => {
  const activity = db.get().loginActivity.filter(a => a.userId === req.user.id).slice(0, 50);
  res.json({ activity });
};

exports.listSessions = (req, res) => {
  const sessions = authService.listSessions(req.user.id).map(s => ({
    id: s.id,
    device: s.device,
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    current: s.id === req.session.id,
    expired: !!s.expired
  }));
  res.json({ sessions });
};

exports.terminateSession = (req, res) => {
  if (req.params.sessionId === req.session.id) {
    return res.status(400).json({ error: 'Use sign-out to end the current session.' });
  }
  const done = authService.revokeSession(req.user.id, req.params.sessionId);
  res.status(done ? 200 : 404).json(done ? { ok: true } : { error: 'Session not found.' });
};

exports.reportIncident = (req, res) => {
  const result = authService.reportIncident(req.user.id, req.session.id);
  authService.clearAuthCookie(res);
  res.json({ ...result, message: 'All sessions were terminated. Sign-in remains available, but sensitive actions stay locked for 1 hour or until you change your password. Our security desk has been notified.' });
};
