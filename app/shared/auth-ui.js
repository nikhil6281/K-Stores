// Sign-in card shared by the store (/), worker (/worker) and admin (/admin) portals.
// Layout: "Continue with Google", then a toggle between "Email & Password" and "Email OTP".
// The store also offers "Create account"; the staff portals only sign in (no public sign-up).
// Who may use the staff portals is decided by the server (see staff-login.js), never here.
import {
  auth, NATIVE, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signInWithCredential, signInWithCustomToken,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, updateProfile
} from './firebase.js';
import { api, ApiFailure, esc, h, busy, toast } from './core.js';
import { haptic, btnSuccess } from './tactile.js';

const STR = {
  en: {
    google: 'Continue with Google', or: 'or', tabPassword: 'Email & Password', tabOtp: 'Email OTP',
    email: 'Email', password: 'Password', newPassword: 'Create a password', show: 'Show', hide: 'Hide', name: 'Your name',
    signIn: 'Sign in', createAccount: 'Create account', forgot: 'Forgot password?',
    newHere: 'New to Sri Sai?', createLink: 'Create an account', haveAccount: 'Already have an account?', signInLink: 'Sign in',
    resetNote: 'Enter your account email. We will send you a link to set a new password.', sendReset: 'Send reset link',
    resetSent: (e) => `If an account exists for ${e}, a reset link is on its way. Check your inbox and spam folder.`, back: '← Back to sign in',
    otpNote: 'We will email you a 6-digit code. No password needed.', otpNoteStaff: 'Enter your staff email. If it is registered, we will email you a 6-digit code.',
    sendCode: 'Email me a code', codeSent: (e) => `Enter the 6-digit code we sent to ${e}.`, codeSentStaff: (e) => `If ${e} belongs to Sri Sai staff, a 6-digit code is on its way.`,
    code: '6-digit code', verify: 'Verify and sign in', expiresIn: (t) => `Code expires in ${t}`, expired: 'This code has expired. Please ask for a new one.',
    resend: 'Resend code', resendIn: (s) => `Resend in ${s}s`, changeEmail: 'Use a different email', checkSpam: 'Not there? Check your spam folder.',
    pwHint: 'At least 8 characters.', created: 'Account created. We also sent you a link to verify your email.',
    staffNote: 'Only staff added by the store owner can sign in.',
    err: {
      email: 'Enter a valid email address.', password: 'Enter your password.', short: 'Use at least 8 characters.', name: 'Enter your name.', code: 'Enter the 6-digit code.',
      creds: 'Email or password is incorrect. If you usually sign in with Google or an email code, use that, or tap "Forgot password?".',
      inUse: 'An account with this email already exists. Sign in instead, or tap "Forgot password?".',
      weak: 'This password is too weak. Use at least 8 characters with letters and numbers.',
      tooMany: 'Too many attempts. Please wait a few minutes and try again.', network: 'No internet connection. Check your connection and try again.',
      disabled: 'This account has been disabled. Please contact the store.', otherMethod: 'This email is already registered with a password. Sign in with your password or an email code instead.',
      notAllowed: 'This sign-in method is not available right now. Please use another one.', google: 'Google sign-in did not finish. Please try again or use your email.',
      generic: 'Sign-in failed. Please try again.'
    }
  },
  te: {
    google: 'Google తో కొనసాగండి', or: 'లేదా', tabPassword: 'ఇమెయిల్ & పాస్‌వర్డ్', tabOtp: 'ఇమెయిల్ OTP',
    email: 'ఇమెయిల్', password: 'పాస్‌వర్డ్', newPassword: 'పాస్‌వర్డ్ సృష్టించండి', show: 'చూపు', hide: 'దాచు', name: 'మీ పేరు',
    signIn: 'సైన్ ఇన్', createAccount: 'ఖాతా సృష్టించండి', forgot: 'పాస్‌వర్డ్ మర్చిపోయారా?',
    newHere: 'శ్రీ సాయి కి కొత్తవారా?', createLink: 'ఖాతా సృష్టించండి', haveAccount: 'ఇప్పటికే ఖాతా ఉందా?', signInLink: 'సైన్ ఇన్',
    resetNote: 'మీ ఖాతా ఇమెయిల్ ఇవ్వండి. కొత్త పాస్‌వర్డ్ కోసం లింక్ పంపుతాము.', sendReset: 'రీసెట్ లింక్ పంపు',
    resetSent: (e) => `${e} కు ఖాతా ఉంటే, రీసెట్ లింక్ పంపాము. ఇన్‌బాక్స్ మరియు స్పామ్ ఫోల్డర్ చూడండి.`, back: '← సైన్ ఇన్‌కు వెనక్కి',
    otpNote: 'మీ ఇమెయిల్‌కు 6 అంకెల కోడ్ పంపుతాము. పాస్‌వర్డ్ అవసరం లేదు.', otpNoteStaff: 'మీ సిబ్బంది ఇమెయిల్ ఇవ్వండి. నమోదై ఉంటే 6 అంకెల కోడ్ పంపుతాము.',
    sendCode: 'కోడ్ పంపు', codeSent: (e) => `${e} కు పంపిన 6 అంకెల కోడ్ నమోదు చేయండి.`, codeSentStaff: (e) => `${e} శ్రీ సాయి సిబ్బందిది అయితే, 6 అంకెల కోడ్ పంపాము.`,
    code: '6 అంకెల కోడ్', verify: 'ధృవీకరించి సైన్ ఇన్', expiresIn: (t) => `కోడ్ గడువు ${t} లో ముగుస్తుంది`, expired: 'ఈ కోడ్ గడువు ముగిసింది. కొత్త కోడ్ అడగండి.',
    resend: 'కోడ్ మళ్ళీ పంపు', resendIn: (s) => `${s} సె. తర్వాత మళ్ళీ పంపండి`, changeEmail: 'వేరే ఇమెయిల్ వాడండి', checkSpam: 'కనిపించలేదా? స్పామ్ ఫోల్డర్ చూడండి.',
    pwHint: 'కనీసం 8 అక్షరాలు.', created: 'ఖాతా సృష్టించబడింది. మీ ఇమెయిల్ ధృవీకరణ లింక్ కూడా పంపాము.',
    staffNote: 'యజమాని జోడించిన సిబ్బంది మాత్రమే సైన్ ఇన్ అవ్వగలరు.',
    err: {
      email: 'సరైన ఇమెయిల్ ఇవ్వండి.', password: 'మీ పాస్‌వర్డ్ ఇవ్వండి.', short: 'కనీసం 8 అక్షరాలు వాడండి.', name: 'మీ పేరు ఇవ్వండి.', code: '6 అంకెల కోడ్ ఇవ్వండి.',
      creds: 'ఇమెయిల్ లేదా పాస్‌వర్డ్ తప్పు. మీరు సాధారణంగా Google లేదా ఇమెయిల్ కోడ్‌తో వస్తే, అలాగే సైన్ ఇన్ చేయండి, లేదా "పాస్‌వర్డ్ మర్చిపోయారా?" నొక్కండి.',
      inUse: 'ఈ ఇమెయిల్‌తో ఇప్పటికే ఖాతా ఉంది. సైన్ ఇన్ చేయండి, లేదా "పాస్‌వర్డ్ మర్చిపోయారా?" నొక్కండి.',
      weak: 'ఈ పాస్‌వర్డ్ బలహీనంగా ఉంది. అక్షరాలు, అంకెలతో కనీసం 8 అక్షరాలు వాడండి.',
      tooMany: 'చాలా ప్రయత్నాలు. కొన్ని నిమిషాలు ఆగి మళ్ళీ ప్రయత్నించండి.', network: 'ఇంటర్నెట్ లేదు. కనెక్షన్ చూసి మళ్ళీ ప్రయత్నించండి.',
      disabled: 'ఈ ఖాతా నిలిపివేయబడింది. స్టోర్‌ను సంప్రదించండి.', otherMethod: 'ఈ ఇమెయిల్ ఇప్పటికే పాస్‌వర్డ్‌తో నమోదై ఉంది. పాస్‌వర్డ్ లేదా ఇమెయిల్ కోడ్‌తో సైన్ ఇన్ చేయండి.',
      notAllowed: 'ఈ సైన్ ఇన్ పద్ధతి ఇప్పుడు అందుబాటులో లేదు. వేరేది వాడండి.', google: 'Google సైన్ ఇన్ పూర్తి కాలేదు. మళ్ళీ ప్రయత్నించండి లేదా ఇమెయిల్ వాడండి.',
      generic: 'సైన్ ఇన్ విఫలమైంది. మళ్ళీ ప్రయత్నించండి.'
    }
  }
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CANCELLED = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled', 'auth/redirect-cancelled-by-user'];

export const isNativeApp = () => NATIVE;

/**
 * Google sign-in. Website: popup, or a full-page redirect where popups are blocked.
 * Android app: Google blocks its sign-in page inside WebViews, so the native Google account picker
 * (@capacitor-firebase/authentication) returns a Google ID token and the Firebase JS SDK signs in with it.
 * Returns the UserCredential, or null when the page is redirecting or the user cancelled.
 */
export async function signInWithGoogle() {
  if (isNativeApp()) {
    const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
    let r;
    try { r = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true }); }
    catch (e) { if (/cancel/i.test(String(e?.message || e?.code || ''))) return null; throw Object.assign(new Error(e?.message || 'google'), { code: 'auth/google-native' }); }
    const idToken = r?.credential?.idToken;
    if (!idToken) return null;
    return signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { return await signInWithPopup(auth, provider); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) { await signInWithRedirect(auth, provider); return null; }
    if (CANCELLED.includes(e.code)) return null;
    throw e;
  }
}

/** Friendly message for a Firebase Auth or API error, or null when there is nothing to show (user cancelled). */
export function authErrorMessage(e, lang = 'en') {
  const E = (STR[lang] || STR.en).err;
  if (!e) return E.generic;
  if (e instanceof ApiFailure) return e.message;
  switch (e.code) {
    case 'auth/invalid-credential': case 'auth/invalid-login-credentials': case 'auth/wrong-password': case 'auth/user-not-found': return E.creds;
    case 'auth/email-already-in-use': return E.inUse;
    case 'auth/weak-password': case 'auth/password-does-not-meet-requirements': return E.weak;
    case 'auth/invalid-email': case 'auth/missing-email': return E.email;
    case 'auth/missing-password': return E.password;
    case 'auth/too-many-requests': return E.tooMany;
    case 'auth/network-request-failed': return E.network;
    case 'auth/user-disabled': return E.disabled;
    case 'auth/account-exists-with-different-credential': case 'auth/credential-already-in-use': return E.otherMethod;
    case 'auth/operation-not-allowed': case 'auth/admin-restricted-operation': return E.notAllowed;
    case 'auth/google-native': case 'auth/internal-error': case 'auth/unauthorized-domain': return E.google;
    default: return CANCELLED.includes(e.code) ? null : E.generic;
  }
}

const GOOGLE_G = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

/**
 * Builds the sign-in card. portal: 'customer' (sign in + create account) or 'staff' (sign in only).
 * onSignedIn(user, { method, created, name }) runs after a successful sign-in; `name` is set after sign-up.
 */
export function authCard({ portal = 'customer', lang = 'en', onSignedIn, startTab = 'password' } = {}) {
  const T = STR[lang] || STR.en;
  const isCustomer = portal === 'customer';
  const st = { tab: startTab === 'otp' ? 'otp' : 'password', mode: 'signin', email: '', otp: null, timer: null };
  const root = h(`<div class="auth">
    <button type="button" class="btn btn-google btn-lg btn-block" data-a="google">${GOOGLE_G}<span>${esc(T.google)}</span></button>
    <div class="auth-or" role="separator"><span>${esc(T.or)}</span></div>
    <div class="seg auth-tabs" role="tablist" aria-label="${esc(T.email)}">
      <button type="button" role="tab" data-tab="password">${esc(T.tabPassword)}</button>
      <button type="button" role="tab" data-tab="otp">${esc(T.tabOtp)}</button>
    </div>
    <div class="auth-pane" role="tabpanel"></div>
    ${isCustomer ? '' : `<p class="tiny muted center mt">${esc(T.staffNote)}</p>`}
  </div>`);
  const pane = root.querySelector('.auth-pane');
  const stop = () => { clearInterval(st.timer); st.timer = null; };

  const success = async (btn, method, created = false, name = '') => {
    haptic('success');
    await btnSuccess(btn);
    stop();
    if (onSignedIn) onSignedIn(auth.currentUser, { method, created, name });
  };
  const showErr = (e, inputForInline) => {
    const msg = authErrorMessage(e, lang);
    if (!msg) return;
    haptic('error');
    if (inputForInline) setFieldError(inputForInline, msg); else formMsg(msg, 'error');
  };
  const formMsg = (msg, kind = 'error') => {
    const m = pane.querySelector('.auth-msg');
    if (!m) { toast(msg, kind === 'error' ? 'error' : 'ok', 6000); return; }
    m.className = `auth-msg notice ${kind === 'error' ? 'notice-danger' : kind === 'info' ? 'notice-info' : 'notice-ok'}`;
    m.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    m.textContent = msg; m.hidden = false;
  };
  const clearMsg = () => { const m = pane.querySelector('.auth-msg'); if (m) m.hidden = true; };

  // ---- Google ----
  const gBtn = root.querySelector('[data-a="google"]');
  gBtn.onclick = () => busy(gBtn, async () => {
    clearMsg();
    try { const cred = await signInWithGoogle(); if (cred) await success(gBtn, 'google'); }
    catch (e) { showErr(e); }
  });

  // ---- Tabs ----
  const tabs = root.querySelectorAll('[data-tab]');
  const setTab = (tab) => {
    st.tab = tab; stop();
    tabs.forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    if (tab !== 'otp') renderPassword();
    else if (st.otp && st.otp.email === st.email) renderOtpCode();
    else renderOtpEmail();
  };
  tabs.forEach((b) => { b.onclick = () => { haptic('light'); setTab(b.dataset.tab); }; });

  // ---- Email & Password ----
  function renderPassword() {
    const m = st.mode;
    if (m === 'reset') {
      pane.innerHTML = `<form class="auth-form" novalidate>
        <p class="small muted mb">${esc(T.resetNote)}</p>
        ${field('auEmail', T.email, `<input id="auEmail" type="email" inputmode="email" autocomplete="username" value="${esc(st.email)}" placeholder="name@example.com">`)}
        <div class="auth-msg" hidden></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${esc(T.sendReset)}</button>
        <button type="button" class="link-btn mt" data-mode="signin">${esc(T.back)}</button>
      </form>`;
    } else {
      const up = m === 'signup';
      pane.innerHTML = `<form class="auth-form" novalidate>
        ${up ? field('auName', T.name, '<input id="auName" autocomplete="name" maxlength="60">') : ''}
        ${field('auEmail', T.email, `<input id="auEmail" type="email" inputmode="email" autocomplete="${up ? 'email' : 'username'}" value="${esc(st.email)}" placeholder="name@example.com">`)}
        ${field('auPass', up ? T.newPassword : T.password, `<div class="pw-wrap"><input id="auPass" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" maxlength="128"><button type="button" class="pw-toggle" aria-label="${esc(T.show)}" aria-pressed="false">${esc(T.show)}</button></div>`, up ? T.pwHint : '')}
        ${up ? '' : `<div class="auth-row"><button type="button" class="link-btn" data-mode="reset">${esc(T.forgot)}</button></div>`}
        <div class="auth-msg" hidden></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${esc(up ? T.createAccount : T.signIn)}</button>
        ${isCustomer ? `<p class="small center mt">${esc(up ? T.haveAccount : T.newHere)} <button type="button" class="link-btn" data-mode="${up ? 'signin' : 'signup'}">${esc(up ? T.signInLink : T.createLink)}</button></p>` : ''}
      </form>`;
      const pw = pane.querySelector('#auPass'), tog = pane.querySelector('.pw-toggle');
      tog.onclick = () => { const show = pw.type === 'password'; pw.type = show ? 'text' : 'password'; tog.textContent = show ? T.hide : T.show; tog.setAttribute('aria-pressed', String(show)); tog.setAttribute('aria-label', show ? T.hide : T.show); pw.focus(); };
    }
    pane.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { st.email = (pane.querySelector('#auEmail')?.value || st.email).trim(); st.mode = b.dataset.mode; renderPassword(); pane.querySelector('input')?.focus(); }; });
    wireInputs();
    const form = pane.querySelector('form'), btn = form.querySelector('[type="submit"]');
    form.onsubmit = (ev) => {
      ev.preventDefault();
      busy(btn, async () => {
        clearMsg();
        const emailIn = pane.querySelector('#auEmail'), passIn = pane.querySelector('#auPass'), nameIn = pane.querySelector('#auName');
        const email = emailIn.value.trim().toLowerCase(); st.email = email;
        let bad = false;
        if (nameIn && nameIn.value.trim().length < 2) { setFieldError(nameIn, T.err.name); bad = true; }
        if (!EMAIL_RE.test(email)) { setFieldError(emailIn, T.err.email); bad = true; }
        if (passIn && !passIn.value) { setFieldError(passIn, T.err.password); bad = true; }
        else if (passIn && st.mode === 'signup' && passIn.value.length < 8) { setFieldError(passIn, T.err.short); bad = true; }
        if (bad) { haptic('error'); pane.querySelector('[aria-invalid="true"]')?.focus(); return; }
        try {
          if (st.mode === 'reset') {
            await sendPasswordResetEmail(auth, email);
            formMsg(T.resetSent(email), 'ok');
            return;
          }
          if (st.mode === 'signup') {
            const name = nameIn.value.trim();
            const cred = await createUserWithEmailAndPassword(auth, email, passIn.value);
            await updateProfile(cred.user, { displayName: name }).catch(() => {});
            sendEmailVerification(cred.user).catch(() => {});
            toast(T.created, 'ok', 6000);
            await success(btn, 'password', true, name);
            return;
          }
          await signInWithEmailAndPassword(auth, email, passIn.value);
          await success(btn, 'password');
        } catch (e) {
          if (e.code === 'auth/email-already-in-use') return showErr(e, emailIn);
          if (e.code === 'auth/weak-password' || e.code === 'auth/password-does-not-meet-requirements') return showErr(e, passIn);
          if (e.code === 'auth/invalid-email') return showErr(e, emailIn);
          showErr(e);
        }
      });
    };
  }

  // ---- Email OTP ----
  function renderOtpEmail() {
    pane.innerHTML = `<form class="auth-form" novalidate>
      <p class="small muted mb">${esc(isCustomer ? T.otpNote : T.otpNoteStaff)}</p>
      ${field('auEmail', T.email, `<input id="auEmail" type="email" inputmode="email" autocomplete="email" value="${esc(st.email)}" placeholder="name@example.com">`)}
      <div class="auth-msg" hidden></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">${esc(T.sendCode)}</button>
    </form>`;
    wireInputs();
    const form = pane.querySelector('form'), btn = form.querySelector('[type="submit"]'), emailIn = pane.querySelector('#auEmail');
    form.onsubmit = (ev) => {
      ev.preventDefault();
      busy(btn, async () => {
        clearMsg();
        const email = emailIn.value.trim().toLowerCase(); st.email = email;
        if (!EMAIL_RE.test(email)) { setFieldError(emailIn, T.err.email); haptic('error'); emailIn.focus(); return; }
        try {
          const r = await api('/api/auth/email-otp/send', { body: { email, portal } });
          haptic('light');
          st.otp = { email, expiresAt: Date.now() + (r.expiresInSec || 300) * 1000, resendAt: Date.now() + (r.resendInSec || 60) * 1000 };
          renderOtpCode();
        } catch (e) {
          if (e instanceof ApiFailure && e.code === 'RESEND_TOO_SOON' && st.otp && st.otp.email === email) { st.otp.resendAt = Date.now() + (e.data.retryAfterSec || 60) * 1000; renderOtpCode(); return; }
          if (e instanceof ApiFailure && e.code === 'INVALID_EMAIL') return showErr(e, emailIn);
          showErr(e);
        }
      });
    };
  }

  function renderOtpCode() {
    const o = st.otp;
    pane.innerHTML = `<form class="auth-form" novalidate>
      <p class="small mb">${esc(isCustomer ? T.codeSent(o.email) : T.codeSentStaff(o.email))} <span class="muted">${esc(T.checkSpam)}</span></p>
      ${field('auCode', T.code, '<input id="auCode" class="otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*">')}
      <div class="otp-meta small"><span class="otp-exp" aria-live="polite"></span><button type="button" class="link-btn otp-resend" disabled></button></div>
      <div class="auth-msg" hidden></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">${esc(T.verify)}</button>
      <button type="button" class="link-btn mt" data-a="change">${esc(T.changeEmail)}</button>
    </form>`;
    wireInputs();
    const form = pane.querySelector('form'), btn = form.querySelector('[type="submit"]'), codeIn = pane.querySelector('#auCode');
    const expEl = pane.querySelector('.otp-exp'), rs = pane.querySelector('.otp-resend');
    const tick = () => {
      if (!root.isConnected || !expEl.isConnected) return stop();
      const left = Math.max(0, Math.ceil((o.expiresAt - Date.now()) / 1000));
      expEl.textContent = left > 0 ? T.expiresIn(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`) : T.expired;
      expEl.classList.toggle('err', left === 0);
      const wait = Math.max(0, Math.ceil((o.resendAt - Date.now()) / 1000));
      if (!rs.classList.contains('is-busy')) { rs.disabled = wait > 0; rs.textContent = wait > 0 ? T.resendIn(wait) : T.resend; }
    };
    stop(); tick(); st.timer = setInterval(tick, 1000);
    codeIn.focus();
    codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.replace(/\D/g, '').slice(0, 6); if (codeIn.value.length === 6) form.requestSubmit(); });
    rs.onclick = () => busy(rs, async () => {
      clearMsg();
      try {
        const r = await api('/api/auth/email-otp/send', { body: { email: o.email, portal } });
        o.expiresAt = Date.now() + (r.expiresInSec || 300) * 1000; o.resendAt = Date.now() + (r.resendInSec || 60) * 1000;
        codeIn.value = ''; codeIn.focus(); formMsg(isCustomer ? T.codeSent(o.email) : T.codeSentStaff(o.email), 'info');
      } catch (e) {
        if (e instanceof ApiFailure && e.code === 'RESEND_TOO_SOON') o.resendAt = Date.now() + (e.data.retryAfterSec || 60) * 1000;
        showErr(e);
      }
    }).then(tick);
    pane.querySelector('[data-a="change"]').onclick = () => { stop(); st.otp = null; renderOtpEmail(); pane.querySelector('#auEmail')?.focus(); };
    form.onsubmit = (ev) => {
      ev.preventDefault();
      busy(btn, async () => {
        clearMsg();
        if (!/^\d{6}$/.test(codeIn.value)) { setFieldError(codeIn, T.err.code); haptic('error'); codeIn.focus(); return; }
        try {
          const r = await api('/api/auth/email-otp/verify', { body: { email: o.email, otp: codeIn.value } });
          await signInWithCustomToken(auth, r.customToken);
          st.otp = null;
          await success(btn, 'email_otp', !!r.created);
        } catch (e) {
          if (e instanceof ApiFailure && ['TOO_MANY_ATTEMPTS', 'CODE_EXPIRED'].includes(e.code)) { o.expiresAt = 0; o.resendAt = 0; tick(); }
          codeIn.value = '';
          showErr(e, e instanceof ApiFailure && e.code === 'INCORRECT_CODE' ? codeIn : null);
          codeIn.focus();
        }
      });
    };
  }

  // ---- Field helpers ----
  function field(id, label, control, hint = '') {
    return `<div class="field"><label for="${id}" class="f-label">${esc(label)}</label>${control}<small class="f-err" id="${id}-err" hidden></small>${hint ? `<small class="f-hint">${esc(hint)}</small>` : ''}</div>`;
  }
  function wireInputs() {
    pane.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => clearFieldError(i)));
  }

  setTab(st.tab);
  return root;
}

function setFieldError(input, msg) {
  const err = document.getElementById(`${input.id}-err`);
  input.setAttribute('aria-invalid', 'true');
  if (err) { err.textContent = msg; err.hidden = false; input.setAttribute('aria-describedby', err.id); }
}
function clearFieldError(input) {
  if (input.getAttribute('aria-invalid') !== 'true') return;
  input.removeAttribute('aria-invalid');
  const err = document.getElementById(`${input.id}-err`);
  if (err) err.hidden = true;
}
