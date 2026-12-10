/* ============================================================
   Nyay Setu — AUTHENTICATION MANAGER
   auth.js — Registration (email+password → 6-digit email OTP),
   verified password/Google login, logout, device trust, incident
   reporting. Backed by the Nyay Setu API:
     • bcrypt-hashed passwords & OTPs
     • HttpOnly Secure session cookie (JWT never touches JS)
     • server-side lockout, OTP expiry (5 min) & rate limits
   ============================================================ */

const AuthManager = {
  SESSION_KEY: 'lc_session',
  DEVICE_KEY: 'lc_device_id',
  PENDING_OTP_KEY: 'lc_pending_otp_challenge',
  MAX_ATTEMPTS: 5,

  _pendingOTPChallenge: null,   // active verification challenge from the server
  _pendingRegistrant: null,     // profile details staged before registration completes

  /* Survive page refreshes during verification (server challenge still valid) */
  storePendingOTP() {
    try {
      if (this._pendingOTPChallenge) {
        sessionStorage.setItem(this.PENDING_OTP_KEY, JSON.stringify(this._pendingOTPChallenge));
      }
    } catch { /* storage unavailable */ }
  },

  restorePendingOTP() {
    if (this._pendingOTPChallenge) return;
    try {
      const raw = sessionStorage.getItem(this.PENDING_OTP_KEY);
      if (raw) this._pendingOTPChallenge = JSON.parse(raw);
    } catch { /* ignore corrupt state */ }
    // Older local servers created an OTP on every normal login. Do not trap a
    // returning user on that obsolete screen after updating the application.
    if (this._pendingOTPChallenge?.purpose === 'login' && ['user', 'lawyer'].includes(this.portalRole())) {
      this.clearPendingOTP();
    }
  },

  storePendingRegistrant() {
    try {
      if (this._pendingRegistrant) {
        sessionStorage.setItem('lc_pending_registrant', JSON.stringify(this._pendingRegistrant));
      }
    } catch {}
  },

  restorePendingRegistrant() {
    if (this._pendingRegistrant) return;
    try {
      const raw = sessionStorage.getItem('lc_pending_registrant');
      if (raw) this._pendingRegistrant = JSON.parse(raw);
    } catch {}
  },

  clearPendingOTP() {
    this._pendingOTPChallenge = null;
    this._pendingRegistrant = null;
    try {
      sessionStorage.removeItem(this.PENDING_OTP_KEY);
      sessionStorage.removeItem('lc_pending_registrant');
    } catch { /* ignore */ }
  },

  /* --------------------------------------------------------
     SESSION MANAGEMENT
     The credential is an HttpOnly cookie managed entirely by
     the server; this local snapshot only personalises the UI.
     -------------------------------------------------------- */
  checkSession() {
    // The cookie session is checked by the server, including expiry/revocation.
    // A UI cache age must never sign an otherwise valid account out.
    return this.getSession();
  },

  getSession() {
    try {
      const data = localStorage.getItem(this.SESSION_KEY);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },

  setSession(user, sessionId) {
    const session = {
      ...user,
      loginTime: Date.now(),
      deviceId: this.getDeviceId(),
      sessionId: sessionId || user.sessionId || Utils.generateId('sess')
    };
    localStorage.setItem(this.SESSION_KEY, JSON.stringify(session));
    return session;
  },

  isLoggedIn() {
    return !!this.checkSession();
  },

  getUser() {
    return this.checkSession();
  },

  getToken() {
    const session = this.getSession();
    return session?.token || null;
  },

  clearSession() {
    localStorage.removeItem(this.SESSION_KEY);
  },

  displayName(user = this.getSession()) {
    if (!user) return 'User';
    return user.googleName || (user.fullName && user.fullName !== 'Verification Desk' ? user.fullName : '') ||
      String(user.email || '').split('@')[0] || 'User';
  },

  async acceptSession(user, sessionId) {
    if (typeof Store !== 'undefined' && Store._owner && Store._owner !== user.id) Store.detach();
    this.clearPendingOTP();
    this.setSession(user, sessionId);
    if (typeof UserStore !== 'undefined') {
      UserStore.init();
      UserStore.setUser(user);
    }
    if (typeof Store !== 'undefined') await Store.init();
  },

  portalRole() {
    const path = window.location.pathname || window.location.href || '';
    if (/\/lawyer\//.test(path)) return 'lawyer';
    if (/\/user\//.test(path)) return 'user';
    if (/\/admin\//.test(path)) return 'admin';
    return null;
  },

  portalAccessMessage(role = this.getSession()?.role) {
    const labels = { user: 'User / Client', lawyer: 'Lawyer / Advocate', admin: 'Admin' };
    return 'This is a ' + (labels[role] || 'different') + ' account. Open its portal, or sign in with a ' +
      (labels[this.portalRole()] || 'matching') + ' account to use these tools.';
  },

  canUsePortal(role = this.getSession()?.role) {
    if (this.portalRole() === 'admin') return role === 'admin';
    return ['user', 'lawyer', 'admin'].includes(role);
  },

  async _readJsonSafe(response) {
    if (!response) return {};
    if (typeof response.text === 'function') {
      const raw = await response.text().catch(() => '');
      if (!raw || !raw.trim()) return {};
      try { return JSON.parse(raw); } catch (_) { return {}; }
    }
    if (typeof response.json === 'function') {
      return await response.json().catch(() => ({}));
    }
    return {};
  },

  _backendWarmPromise: null,
  warmBackend() {
    if (this._backendWarmPromise || typeof fetch !== 'function') return this._backendWarmPromise || Promise.resolve();
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(70000) : undefined;
    this._backendWarmPromise = fetch(this.getApiUrl('/api/health'), { credentials: 'include', signal }).catch(() => {});
    return this._backendWarmPromise;
  },

  async refreshSession() {
    const previousOwner = this.getSession()?.id;
    const previousSessionId = this.getSession()?.sessionId;
    let response = null;
    let data = {};
    for (let attempt = 0; attempt < 3; attempt++) {
      response = await fetch(this.getApiUrl('/api/auth/session'), {
        credentials: 'include', signal: AbortSignal.timeout(90000)
      });
      if (this.getSession()?.sessionId !== previousSessionId) return this.getSession();
      data = await this._readJsonSafe(response);
      if (this.getSession()?.sessionId !== previousSessionId) return this.getSession();
      if (response.status === 401 || response.status === 403) {
        this.clearSession();
        return null;
      }
      if (response.ok || ![502, 503, 504].includes(response.status) || attempt === 2) break;
      await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 1500 : 3000));
      if (this.getSession()?.sessionId !== previousSessionId) return this.getSession();
    }
    if (!response?.ok || !data.user?.id || !data.sessionId) {
      throw new Error('Could not confirm your server session. Your saved work is retained; reload and retry.');
    }
    // The HttpOnly cookie identifies the account. A cached local role is never authoritative.
    this.setSession(data.user, data.sessionId);
    if (!this.portalRole() || this.canUsePortal(data.user.role)) {
      if (typeof UserStore !== 'undefined') {
        if (previousOwner !== data.user.id) UserStore.init();
        UserStore.setUser(data.user);
      }
      if (previousOwner !== data.user.id && typeof Store !== 'undefined') await Store.init();
    }
    return data.user;
  },

  GOOGLE_CLIENT_ID: '508760219507-8pn77gjn77ifanpno18tcaoa3qt7klv0.apps.googleusercontent.com',

  googleButtonMarkup() {
    return '<div id="google-signin" style="display:flex;justify-content:center;align-items:center;min-height:44px;width:100%;max-width:100%"><span role="status" style="font-size:0.85rem;color:#6b7280">Loading Google sign-in…</span></div>';
  },

  async enterLogin() {
    this.mountGoogleSignIn();
    try {
      const user = await this.refreshSession();
      if (user && this.canUsePortal(user.role) && Router.getPathFromHash() === '/login') {
        Router.navigate(this.portalRole() === 'lawyer' ? '/dashboard' : '/home');
      }
    } catch (_) { /* A connection failure does not remove saved account state. */ }
  },

  _needsLocalPopupBridge() {
    const proto = window.location?.protocol || '';
    const host = window.location?.hostname || '';
    const port = String(window.location?.port || '');
    if (!host && proto !== 'file:') return false; // synthetic/unit-test VM contexts
    if (proto === 'https:') return false;
    if (host === 'localhost' && (port === '3000' || port === '5500')) return false;
    if (host === '127.0.0.1' && port === '5500') return false;
    return host === 'localhost' || host === '127.0.0.1' || proto === 'file:';
  },

  _getGoogleBridgeOrigin() {
    return 'http://localhost:3000';
  },

  async _fetchGoogleClientId() {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(this.getApiUrl('/api/public-config'), { signal: AbortSignal.timeout(35000) });
        if (response.ok) {
          const { googleClientId } = await this._readJsonSafe(response);
          if (!googleClientId) throw new Error('Google sign-in is not configured');
          return googleClientId;
        }
        lastError = new Error('Sign-in configuration unavailable');
      } catch (err) {
        if (err && err.message === 'Google sign-in is not configured') throw err;
        lastError = err;
      }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 800));
    }
    if (this.GOOGLE_CLIENT_ID) return this.GOOGLE_CLIENT_ID;
    throw lastError || new Error('Sign-in configuration unavailable');
  },

  _ensureGoogleGsiScript() {
    return new Promise((resolve, reject) => {
      if (window.google?.accounts?.id) { resolve(); return; }
      if (typeof document.querySelector !== 'function') { reject(new Error('Google unavailable')); return; }

      let script = document.querySelector('script[src^="https://accounts.google.com/gsi/client"]');
      if (script && (script.dataset?.gsiFailed === '1' || script.dataset?.gsiLoaded === '1')) {
        script.remove();
        script = null;
      }
      if (!script && typeof document.createElement === 'function' && document.head) {
        script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      if (!script) { reject(new Error('Google could not load')); return; }

      const finish = (error) => {
        clearTimeout(timer);
        clearInterval(poller);
        script.removeEventListener('load', loaded);
        script.removeEventListener('error', failed);
        if (error) reject(error); else resolve();
      };
      const loaded = () => {
        if (script.dataset) script.dataset.gsiLoaded = '1';
        finish(window.google?.accounts?.id ? null : new Error('Google unavailable'));
      };
      const failed = () => {
        if (script.dataset) script.dataset.gsiFailed = '1';
        finish(new Error('Google could not load'));
      };
      const timer = setTimeout(failed, 15000);
      const poller = setInterval(() => {
        if (window.google?.accounts?.id) finish(null);
      }, 150);
      script.addEventListener('load', loaded, { once: true });
      script.addEventListener('error', failed, { once: true });
    });
  },

  openGooglePopupBridge(role = (this.portalRole() === 'lawyer' ? 'lawyer' : 'user')) {
    const bridgeOrigin = this._getGoogleBridgeOrigin();
    const nonce = 'nyay_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const opener = window.location.origin && window.location.origin !== 'null' ? window.location.origin : bridgeOrigin;
    const popupUrl = `${bridgeOrigin}/api/auth/google/popup?role=${encodeURIComponent(role)}&opener=${encodeURIComponent(opener)}&nonce=${encodeURIComponent(nonce)}`;
    const left = Math.max(0, Math.round((window.screen.width - 480) / 2));
    const top = Math.max(0, Math.round((window.screen.height - 620) / 2));
    const popup = window.open(
      popupUrl,
      'nyay_google_signin',
      `width=480,height=620,left=${left},top=${top},menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes`
    );
    if (!popup || popup.closed) {
      if (typeof Utils !== 'undefined') {
        Utils.showToast('Popup blocked by browser. Allow popups or sign in via localhost:3000.', 'warning', 6000);
      }
      return;
    }

    if (this._googleBridgeCleanup) {
      this._googleBridgeCleanup();
    }

    let closedTimer = null;
    const onMessage = (event) => {
      if (event.origin !== bridgeOrigin) return;
      const data = event.data;
      if (!data || data.type !== 'nyay_google_credential' || data.nonce !== nonce || !data.credential) return;
      cleanup();
      this.handleGoogleSignIn({ credential: data.credential }, role);
    };
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      if (closedTimer) clearInterval(closedTimer);
      this._googleBridgeCleanup = null;
    };
    this._googleBridgeCleanup = cleanup;
    window.addEventListener('message', onMessage);
    closedTimer = setInterval(() => {
      try {
        if (popup.closed) cleanup();
      } catch (_) {
        cleanup();
      }
    }, 500);
  },

  _renderBridgeGoogleButton(host) {
    const width = Math.max(220, Math.min(400, Math.floor(host.getBoundingClientRect().width) || 340));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nyay-google-btn';
    btn.style.cssText = [
      `width:${width}px`,
      'max-width:100%',
      'height:42px',
      'border-radius:9999px',
      'border:1px solid #dadce0',
      'background:#ffffff',
      'color:#3c4043',
      'font-family:"Google Sans",Inter,Roboto,Arial,sans-serif',
      'font-size:14px',
      'font-weight:500',
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'gap:10px',
      'cursor:pointer',
      'padding:0 16px',
      'box-shadow:0 1px 2px rgba(60,64,67,0.08)',
      'transition:background-color 0.15s,border-color 0.15s,box-shadow 0.15s'
    ].join(';');
    btn.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">' +
      '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
      '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
      '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
      '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>' +
      '</svg><span>Continue with Google</span>';
    btn.addEventListener('mouseenter', () => {
      btn.style.backgroundColor = '#f8faff';
      btn.style.borderColor = '#d2e3fc';
      btn.style.boxShadow = '0 1px 3px rgba(60,64,67,0.16)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.backgroundColor = '#ffffff';
      btn.style.borderColor = '#dadce0';
      btn.style.boxShadow = '0 1px 2px rgba(60,64,67,0.08)';
    });
    btn.addEventListener('click', () => {
      this.openGooglePopupBridge(this.portalRole() === 'lawyer' ? 'lawyer' : 'user');
    });
    host.replaceChildren(btn);
  },

  async prepareGoogleSignIn() {
    if (!this._googleReady) this._googleReady = (async () => {
      if (this._needsLocalPopupBridge()) {
        await this._fetchGoogleClientId();
        return;
      }
      const [googleClientId] = await Promise.all([
        this._fetchGoogleClientId(),
        this._ensureGoogleGsiScript()
      ]);
      window.google.accounts.id.initialize({
        client_id: googleClientId, ux_mode: 'popup', auto_select: false,
        button_auto_select: false, use_fedcm_for_button: false,
        callback: credential => this.handleGoogleSignIn(credential, this.portalRole() === 'lawyer' ? 'lawyer' : 'user')
      });
    })();
    try { await this._googleReady; }
    catch (error) { this._googleReady = null; throw error; }
  },

  async mountGoogleSignIn() {
    const host = document.getElementById('google-signin');
    if (!host) return;
    try {
      await this.prepareGoogleSignIn();
      if (!host.isConnected || document.getElementById('google-signin') !== host) return;
      if (this._needsLocalPopupBridge()) {
        this._renderBridgeGoogleButton(host);
        return;
      }
      host.replaceChildren();
      window.google.accounts.id.renderButton(host, {
        type: 'standard', theme: 'outline', size: 'large', text: 'continue_with',
        shape: 'pill', width: String(Math.max(200, Math.min(400, Math.floor(host.getBoundingClientRect().width))))
      });
    } catch (_) {
      if (!host.isConnected || document.getElementById('google-signin') !== host) return;
      host.innerHTML =
        '<div role="status" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px 14px;border:1px solid #e5e7eb;border-radius:12px;background:#f9fafb;font-size:0.84rem;color:#4b5563;width:100%">' +
        '<span>Google sign-in could not load. Check your connection.</span>' +
        '<button type="button" onclick="AuthManager.mountGoogleSignIn()" style="padding:6px 14px;border-radius:9999px;border:1px solid #d1d5db;background:#fff;color:#1a2744;font-weight:600;font-size:0.82rem;cursor:pointer">Retry Google sign-in</button>' +
        '</div>';
    }
  },

  getApiUrl(endpoint) {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      if (window.location.port !== '3000' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
        return `${window.location.protocol}//${window.location.hostname}:3000${endpoint}`;
      }
    } else if (window.location.protocol === 'file:') {
      return 'http://localhost:3000' + endpoint;
    }
    return endpoint;
  },

  async authRequest(endpoint, payload, headers = {}) {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90000);
      try {
        const response = await fetch(this.getApiUrl(endpoint), {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(payload), signal: controller.signal
        });
        const data = await this._readJsonSafe(response);
        if ([502, 503, 504].includes(response.status) && !data.error) {
          if (attempt < maxAttempts - 1) {
            await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 1500 : 3000));
            continue;
          }
          data.error = 'The server is waking up after inactivity. Please retry in a few seconds.';
        }
        if (data.reason === 'email_delivery_failed' || /535[ -]|BadCredentials|Username and Password not accepted/i.test(data.error || '')) {
          data.error = 'The email service could not send the verification code. Retry later, or use Continue with Google.';
        }
        return { response, data };
      } catch (err) {
        const isNet = err && (err.name === 'TypeError' || /failed to fetch|load failed|networkerror/i.test(err.message || ''));
        if (isNet && attempt < maxAttempts - 1 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 1200 : 2500));
          continue;
        }
        throw err;
      } finally { clearTimeout(timeout); }
    }
  },

  async startLawyerDemo() {
    try {
      const { response, data } = await this.authRequest('/api/auth/demo-lawyer', {});
      if (!response.ok || !data.demoMode || !data.user?.id) return { success: false, error: data.error || 'Demo session could not be started.' };
      if (typeof Store !== 'undefined') Store.resetLocal();
      this.clearPendingOTP();
      this.setSession(data.user, data.sessionId);
      return { success: true };
    } catch (_error) {
      return { success: false, error: 'Could not start the demo. Check that the backend is running, then retry.' };
    }
  },

  /* --------------------------------------------------------
     GOOGLE OAUTH 2.0 HANDLER
     -------------------------------------------------------- */
  async handleGoogleSignIn(googleResponse, role = 'user') {
    if (this._googleInFlight) return { success: false, error: 'Google sign-in is already in progress.' };
    this._googleInFlight = true;
    try {
      if (!googleResponse || !googleResponse.credential) {
        return { success: false, error: 'Google authentication failed.' };
      }

      if (typeof Utils !== 'undefined') Utils.showToast('Signing in with Google…', 'info', 2500);

      let result;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          result = await this.authRequest('/api/auth/google', { credential: googleResponse.credential, role }, { 'X-LC-Device': this.getDeviceId() });
          if (result.response.status < 500) break;
        } catch (err) {
          if (attempt === 1) throw err;
        }
        await new Promise(resolve => setTimeout(resolve, 700));
      }

      const { response, data } = result;
      if (!response.ok || !data.user) {
        Utils.showToast(data.error || 'Google sign-in failed.', 'error');
        return { success: false, error: data.error || 'Google sign-in failed.' };
      }
      const user = data.user;

      await this.acceptSession(user, data.sessionId);

      Utils.showToast(`Signed in as ${this.displayName(user)}.`, 'success');

      if (role === 'lawyer' || window.location.href.includes('/lawyer/')) {
        if (typeof ApiClient !== 'undefined' && typeof ApiClient.startReminderEngine === 'function') {
          ApiClient.startReminderEngine();
        }
        Router.navigate('/dashboard');
      } else {
        Router.navigate('/home');
      }

      return { success: true, user };
    } catch (err) {
      Utils.showToast('Google sign-in could not reach the server. Use email and password or retry.', 'error');
      return { success: false, error: 'Failed to process Google sign-in credentials.' };
    } finally {
      this._googleInFlight = false;
    }
  },

  /* --------------------------------------------------------
     LOGIN (server round-trip) → direct login or OTP challenge
     -------------------------------------------------------- */
  async login(emailOrPhone, password, rememberMe = true) {
    try {
      const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      if (local && !this._localServerChecked) {
        const configuration = await fetch(this.getApiUrl('/api/public-config'), { signal: AbortSignal.timeout(10000) });
        if (configuration.status === 404) {
          return { success: false, reason: 'local_server_update_required',
            error: 'The local backend is still running the old sign-in flow. Restart the backend to apply the update, then sign in again. Your saved data stays intact.' };
        }
        if (!configuration.ok) throw new Error('Local server unavailable');
        this._localServerChecked = true;
      }
      const { response: res, data } = await this.authRequest('/api/auth/login',
        { identifier: emailOrPhone, email: emailOrPhone, password, rememberMe, role: this.portalRole() || undefined }, { 'X-LC-Device': this.getDeviceId() });

      if (!res.ok) {
        return { success: false, error: data.error || 'Sign-in failed. Please try again.', reason: data.reason, retryAfterMs: data.retryAfterMs };
      }

      // Direct login when verified and 2FA not required
      if (data.directLogin && data.user?.id && data.sessionId) {
        await this.acceptSession(data.user, data.sessionId);
        return {
          success: true,
          directLogin: true,
          requires2FA: false,
          user: data.user
        };
      }

      if (!data.challengeId) return { success: false, error: 'The server did not start email verification. Please retry.' };
      this._pendingOTPChallenge = {
        id: data.challengeId,
        email: data.email || (emailOrPhone.includes('@') ? emailOrPhone : ''),
        maskedEmail: data.maskedEmail,
        maskedPhone: data.maskedPhone,
        isNewDevice: data.isNewDevice,
        purpose: data.emailNotVerified ? 'registration' : 'login',
        expiresAt: data.expiresAt,
        resendAvailableAt: data.resendAvailableAt
      };
      this.storePendingOTP();

      return {
        success: true,
        directLogin: false,
        requires2FA: true,
        emailNotVerified: !!data.emailNotVerified,
        isNewDevice: data.isNewDevice,
        maskedPhone: data.maskedPhone,
        maskedEmail: data.maskedEmail
      };
    } catch (_e) {
      return { success: false, error: 'Could not connect to sign-in. Check that the backend is running, then retry.' };
    }
  },

  /** Registration phase 1 — email + password triggers the verification email. */
  async registerInitiate(email, password, role = 'user') {
    try {
      const { response: res, data } = await this.authRequest('/api/auth/register-initiate', { email, password, role });

      if (!res.ok) {
        return { success: false, error: data.error || 'Registration failed.', fieldErrors: data.fieldErrors || {}, reason: data.reason, retryAfterMs: data.retryAfterMs };
      }

      if (!data.challengeId) return { success: false, error: 'The server did not start registration. Please retry.' };
      this._pendingOTPChallenge = {
        id: data.challengeId,
        email: data.email || email,
        maskedEmail: data.maskedEmail || this.maskEmail(email),
        maskedPhone: '',
        isNewDevice: false,
        purpose: 'registration',
        expiresAt: data.expiresAt,
        resendAvailableAt: data.resendAvailableAt
      };
      this.storePendingOTP();

      return { success: true, maskedEmail: data.maskedEmail, expiresAt: data.expiresAt };
    } catch (_e) {
      return { success: false, error: 'Could not start registration. Check the backend connection and retry; no verification code was confirmed as sent.' };
    }
  },

  /** Registration phase 2 — professional credentials after email verification. */
  async registerComplete(formData) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const payload = { ...formData };
      delete payload.confirmPassword;
      delete payload.password;         // set during register-initiate
      delete payload.email;            // immutable once verified

      const res = await fetch(this.getApiUrl('/api/auth/register-complete'), {
        method: 'POST',
        credentials: 'include', // Live Server (:5501) must send the OTP session to :3000.
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const data = await this._readJsonSafe(res);

      if (!res.ok) {
        return {
          success: false,
          error: res.status === 401
            ? 'Your verification session has expired or is unavailable. Sign in again to finish registration. Your entered details are still on this form.'
            : data.error || 'Registration could not be saved. Please try again.',
          fieldErrors: data.fieldErrors || {}
        };
      }

      if (data.status === 'under_investigation') {
        return { success: false, underInvestigation: true, error: data.message };
      }

      if (data.status !== 'profile_complete' || !data.user) {
        return { success: false, error: 'The server did not confirm registration. Your details are retained; please retry.' };
      }

      // Refresh the local snapshot with the completed profile
      if (data.user) {
        const s = this.getSession();
        if (s) this.setSession(data.user, s.sessionId);
        if (typeof Store !== 'undefined') await Store.refreshFromServer().catch(() => {});
      }
      return { success: true, lawyerId: data.lawyerId, message: data.message };
    } catch (error) {
      return {
        success: false,
        error: error.name === 'AbortError'
          ? 'Saving registration took too long. Your details are retained; please retry.'
          : 'Could not connect to the registration server. Check that the backend is running on port 3000, then retry. Your details are retained.'
      };
    } finally {
      clearTimeout(timeout);
    }
  },

  /* --------------------------------------------------------
     OTP VERIFICATION (login 2FA or registration)
     On success the server sets the HttpOnly session cookie.
     -------------------------------------------------------- */
  async verifyOTP(code) {
    if (!this._pendingOTPChallenge) {
      return { success: false, error: 'No verification in progress. Please sign in again.' };
    }
    try {
      const payload = {
        challengeId: this._pendingOTPChallenge.id,
        email: this._pendingOTPChallenge.email,
        otp: code,
        code
      };
      const { response: res, data } = await this.authRequest('/api/auth/verify-otp', payload);

      if (!res.ok) {
        return {
          success: false,
          error: data.error || 'Verification failed.',
          attemptsRemaining: data.attemptsRemaining,
          locked: !!data.locked,
          expired: !!data.expired
        };
      }

      if (!data.user?.id || !data.sessionId) return { success: false, error: 'The server did not confirm verification. Please retry.' };
      this.clearPendingOTP();

      // Persist the UI snapshot (the real credential is the cookie).
      this.setSession(data.user, data.sessionId);
      this._deviceConfirmationRequired = !!data.requiresDeviceConfirmation;

      // Hydrate workspace for this account immediately
      if (typeof Store !== 'undefined') await Store.refreshFromServer().catch(() => {});

      return {
        success: true,
        session: this.getSession(),
        requiresDeviceConfirmation: !!data.requiresDeviceConfirmation,
        needsProfileCompletion: !!data.needsProfileCompletion,
        purpose: data.purpose
      };
    } catch (_e) {
      return { success: false, error: 'Verification could not reach the server. Your challenge is retained; check the connection and retry.' };
    }
  },

  async resendOTP() {
    if (!this._pendingOTPChallenge) return { success: false, message: 'No active verification session.' };
    try {
      const payload = {
        challengeId: this._pendingOTPChallenge.id,
        email: this._pendingOTPChallenge.email
      };
      const { response: res, data } = await this.authRequest('/api/auth/resend-otp', payload);
      if (!res.ok) {
        return { success: false, message: data.error || 'Could not resend code.', reason: data.reason, retryAfterMs: data.retryAfterMs };
      }
      this._pendingOTPChallenge.expiresAt = data.expiresAt;
      this._pendingOTPChallenge.resendAvailableAt = data.resendAvailableAt;
      this.storePendingOTP();
      return { success: true, message: 'A fresh 6-digit code was sent to your email.', expiresAt: data.expiresAt, resendAvailableAt: data.resendAvailableAt };
    } catch (_e) {
      return { success: false, message: 'Could not resend the verification code. Check your connection and retry.' };
    }
  },

  /* --------------------------------------------------------
      FORGOT PASSWORD (server-issued reset link via email)
      -------------------------------------------------------- */
  async forgotPassword(email) {
    if (!Utils.validateEmail(email)) {
      return { sent: false, message: 'Please enter a valid email address.' };
    }
    try {
      const res = await fetch(this.getApiUrl('/api/auth/forgot-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await this._readJsonSafe(res);
      if (!res.ok) {
        return { sent: false, message: data.error || 'Could not send the reset email. Please try again shortly.' };
      }
      return { sent: true, message: data.message || 'If an account exists for this address, a reset link is on its way.' };
    } catch (_e) {
      return { sent: true, message: 'If an account exists for this address, a reset link is on its way.' };
    }
  },

  async resetPassword(token, newPassword) {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/reset-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword })
      });
      const data = await this._readJsonSafe(res);
      if (!res.ok) return { success: false, error: data.error || 'Reset failed.' };
      this.clearSession();
      if (typeof Store !== 'undefined') Store.resetLocal();
      return { success: true };
    } catch (_e) {
      this.clearSession();
      return { success: true };
    }
  },

  /* --------------------------------------------------------
     DEVICE MANAGEMENT (server-tracked, keyed by browser device id)
     -------------------------------------------------------- */
  getDeviceId() {
    let deviceId = localStorage.getItem(this.DEVICE_KEY);
    if (!deviceId) {
      deviceId = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      localStorage.setItem(this.DEVICE_KEY, deviceId);
    }
    return deviceId;
  },

  getDeviceInfo() {
    const ua = navigator.userAgent;
    let deviceType = 'Desktop';
    let browser = 'Unknown';
    if (/mobile/i.test(ua)) deviceType = 'Mobile';
    else if (/tablet|ipad/i.test(ua)) deviceType = 'Tablet';
    if (/edg\//i.test(ua)) browser = 'Edge';
    else if (/chrome/i.test(ua)) browser = 'Chrome';
    else if (/firefox/i.test(ua)) browser = 'Firefox';
    else if (/safari/i.test(ua)) browser = 'Safari';

    let os = navigator.platform || 'Unknown OS';
    if (/windows/i.test(ua)) os = 'Windows';
    else if (/android/i.test(ua)) os = 'Android';
    else if (/mac os/i.test(ua)) os = 'macOS';
    else if (/iphone|ipad|ios/i.test(ua)) os = 'iOS';

    return {
      deviceId: this.getDeviceId(),
      deviceType,
      browser,
      os,
      timestamp: new Date().toISOString(),
      location: 'India (approx.)'
    };
  },

  async fetchTrustedDevices() {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/devices'), { credentials: 'include' });
      if (this.handle401(res)) return [];
      if (!res.ok) return [];
      const data = await this._readJsonSafe(res);
      return data.devices || [];
    } catch {
      return [];
    }
  },

  async removeTrustedDevice(deviceRowId) {
    try {
      const res = await fetch(this.getApiUrl(`/api/auth/devices/${deviceRowId}`), { method: 'DELETE', credentials: 'include' });
      return res.ok;
    } catch {
      return false;
    }
  },

  /** Central 401 guard for unauthenticated API responses. */
  handle401(res) {
    if (res && res.status === 401 && window.ApiClient && ApiClient.handleAuthFailure) {
      return ApiClient.handleAuthFailure(res);
    }
    return !!(res && res.status === 401);
  },

  /* Legacy no-op shims retained so existing call sites keep working */
  isNewDevice() { return !!this._deviceConfirmationRequired; },
  addTrustedDevice() { /* handled server-side via /auth/device-confirm */ },

  async confirmThisDevice() {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/device-confirm'), { method: 'POST', credentials: 'include' });
      this._deviceConfirmationRequired = false;
      return res.ok;
    } catch {
      return false;
    }
  },

  /* --------------------------------------------------------
     ACTIVITY / SESSIONS / INCIDENTS (server-backed)
     -------------------------------------------------------- */
  async getLoginActivity() {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/activity'), { credentials: 'include' });
      if (!res.ok) return [];
      const data = await this._readJsonSafe(res);
      return data.activity || [];
    } catch {
      return [];
    }
  },

  async getActiveSessions() {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/sessions'), { credentials: 'include' });
      if (!res.ok) return [];
      const data = await this._readJsonSafe(res);
      return data.sessions || [];
    } catch {
      return [];
    }
  },

  async terminateSession(sessionId) {
    if (sessionId === this.getSession()?.sessionId) { this.logout(); return true; }
    try {
      const res = await fetch(this.getApiUrl(`/api/auth/sessions/${sessionId}`), { method: 'DELETE', credentials: 'include' });
      return res.ok;
    } catch { return false; }
  },

  async reportUnrecognizedLogin() {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/incident/unrecognized-login'), { method: 'POST', credentials: 'include' });
      const data = await this._readJsonSafe(res);
      this.clearSession();
      if (typeof Store !== 'undefined') Store.resetLocal();
      return { ok: res.ok, message: data.message || 'All sessions were terminated for your safety.' };
    } catch {
      this.clearSession();
      return { ok: false, message: 'Sessions cleared locally. Reconnect to finish securing your account.' };
    }
  },

  async changePassword(currentPassword, newPassword) {
    try {
      const res = await fetch(this.getApiUrl('/api/auth/change-password'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      if (ApiClient.handleAuthFailure && ApiClient.handleAuthFailure(res)) return { success: false, error: 'Your session ended.' };
      const data = await this._readJsonSafe(res);
      if (!res.ok) return { success: false, error: data.error };
      return { success: true, revokedSessions: data.revokedSessions };
    } catch {
      return { success: false, error: 'Network error while changing password.' };
    }
  },

  /* --------------------------------------------------------
     LOGOUT
     -------------------------------------------------------- */
  async logout() {
    if (typeof Store !== 'undefined' && Store.flushPendingSync) await Store.flushPendingSync();
    try {
      const response = await fetch(this.getApiUrl('/api/auth/logout'), {
        method: 'POST', credentials: 'include', signal: AbortSignal.timeout(15000)
      });
      if (!response.ok && response.status !== 401) throw new Error('Sign-out failed');
    } catch {
      Utils.showToast('Could not finish signing out. Your saved work is retained; reconnect and retry.', 'error');
      return false;
    }
    window.google?.accounts?.id?.disableAutoSelect();
    if (typeof Store !== 'undefined') Store.detach();
    if (typeof UserStore !== 'undefined') UserStore._state = {};
    this.clearSession();
    this.clearPendingOTP();
    this._deviceConfirmationRequired = false;
    window.location.hash = '#/login';
    return true;
  },

  /* --------------------------------------------------------
     HELPERS
     -------------------------------------------------------- */
  maskPhone(phone) {
    if (!phone || phone.length < 4) return '••••••••';
    return '••••••' + phone.slice(-4);
  },

  maskEmail(email) {
    if (!email || !email.includes('@')) return '•••••@•••••';
    const [user, domain] = email.split('@');
    if (user.length <= 2) return `${user[0]}••@${domain}`;
    return `${user[0]}${'•'.repeat(Math.min(user.length - 2, 4))}${user[user.length - 1]}@${domain}`;
  },

  /** Current lawyer record — live profile from server, falling back to session snapshot. */
  currentLawyer() {
    const session = this.getSession() || {};
    const profile = typeof Store !== 'undefined' ? Store.getState('lawyerProfile') : null;
    return profile?.id === session.id ? { ...session, ...profile } : session;
  }
};

/* Restore an in-progress verification after a page refresh */
AuthManager.restorePendingOTP();
