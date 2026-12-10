// Sign-in card shared by the store (/), worker (/worker) and admin (/admin) portals.
// The only way to sign in is "Continue with Google". Who may use the staff portals is decided by
// the server (see staff-login.js), never here.
import { auth, NATIVE, EMULATOR, GoogleAuthProvider, signInWithCredential, googlePopup, googleRedirect, warmUpSignIn } from './firebase.js';
import { ApiFailure, esc, h, busy } from './core.js';
import { haptic, btnSuccess } from './tactile.js';

const STR = {
  en: {
    google: 'Continue with Google', note: 'Use your Google account to sign in. We only use your name and email for your account and orders.',
    noteStaff: 'Sign in with the Google account the store owner added for you.',
    err: {
      tooMany: 'Too many attempts. Please wait a few minutes and try again.', network: 'No internet connection. Check your connection and try again.',
      disabled: 'This account has been disabled. Please contact the store.', notAllowed: 'Google sign-in is not available right now. Please try again later.',
      blocked: 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.',
      generic: 'Google sign-in did not finish. Please try again.'
    }
  },
  te: {
    google: 'Google తో కొనసాగండి', note: 'మీ Google ఖాతాతో సైన్ ఇన్ అవ్వండి. మీ పేరు, ఇమెయిల్ ను ఖాతా మరియు ఆర్డర్ల కోసం మాత్రమే వాడతాము.',
    noteStaff: 'యజమాని మీ కోసం జోడించిన Google ఖాతాతో సైన్ ఇన్ అవ్వండి.',
    err: {
      tooMany: 'చాలా ప్రయత్నాలు. కొన్ని నిమిషాలు ఆగి మళ్ళీ ప్రయత్నించండి.', network: 'ఇంటర్నెట్ లేదు. కనెక్షన్ చూసి మళ్ళీ ప్రయత్నించండి.',
      disabled: 'ఈ ఖాతా నిలిపివేయబడింది. స్టోర్‌ను సంప్రదించండి.', notAllowed: 'Google సైన్ ఇన్ ఇప్పుడు అందుబాటులో లేదు. తర్వాత ప్రయత్నించండి.',
      blocked: 'మీ బ్రౌజర్ Google సైన్ ఇన్ విండోను ఆపింది. ఈ సైట్‌కు పాప్-అప్‌లు అనుమతించి మళ్ళీ ప్రయత్నించండి.',
      generic: 'Google సైన్ ఇన్ పూర్తి కాలేదు. మళ్ళీ ప్రయత్నించండి.'
    }
  }
};

const CANCELLED = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled', 'auth/redirect-cancelled-by-user'];

export const isNativeApp = () => NATIVE;

/**
 * Google sign-in. Website: popup, or a full-page redirect where popups cannot open.
 * Android app: Google blocks its sign-in page inside WebViews, so the native Google account picker
 * (@capacitor-firebase/authentication) returns a Google ID token and the Firebase JS SDK signs in with it.
 * Returns the UserCredential, or null when the page is redirecting or the user cancelled.
 */
export async function signInWithGoogle() {
  // Browser tests against the local Auth emulator only: the Google window needs apis.google.com, so the
  // test supplies an account and the emulator accepts an unsigned Google ID token for it. EMULATOR is
  // never true on the live site, and real Firebase rejects such tokens.
  if (EMULATOR && window.__E2E_GOOGLE_ACCOUNT) {
    const a = window.__E2E_GOOGLE_ACCOUNT;
    return signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: 'g-' + a.email, email: a.email, email_verified: true, name: a.name })));
  }
  if (NATIVE) {
    const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
    const isCancel = (e) => /cancel/i.test(String(e?.message || e?.code || ''));
    const nativeErr = (e, step) => Object.assign(new Error(e?.message || 'google'), { code: 'auth/google-native', detail: `${step}: ${e?.code || ''} ${e?.message || ''}`.trim() });
    let r;
    // The phone's account picker (Credential Manager) first; if that fails on this phone, the older
    // Google sign-in screen, which works on more devices and Play services versions.
    try { r = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true }); }
    catch (e1) {
      if (isCancel(e1)) return null;
      try { r = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true, useCredentialManager: false }); }
      catch (e2) { if (isCancel(e2)) return null; throw nativeErr(e2, 'G1: ' + String(e1?.message || e1?.code || '').slice(0, 70) + ' | G2'); }
    }
    const idToken = r?.credential?.idToken;
    if (!idToken) throw nativeErr({ message: 'no id token' }, 'G3');
    try { return await signInWithCredential(auth, GoogleAuthProvider.credential(idToken)); }
    catch (e) { e.detail = `F: ${e.code || ''} ${e.message || ''}`.trim(); throw e; }
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { return await googlePopup(provider); }
  catch (e) {
    if (e.code === 'auth/operation-not-supported-in-this-environment') { await googleRedirect(provider); return null; }
    if (CANCELLED.includes(e.code)) return null;
    throw e;
  }
}

/** Friendly message for a Firebase Auth or API error, or null when there is nothing to show (user cancelled). */
export function authErrorMessage(e, lang = 'en') {
  const E = (STR[lang] || STR.en).err;
  if (!e) return E.generic;
  if (e instanceof ApiFailure) return e.message;
  if (CANCELLED.includes(e.code)) return null;
  switch (e.code) {
    case 'auth/popup-blocked': return E.blocked;
    case 'auth/too-many-requests': return E.tooMany;
    case 'auth/network-request-failed': return E.network;
    case 'auth/user-disabled': return E.disabled;
    case 'auth/operation-not-allowed': case 'auth/admin-restricted-operation': case 'auth/unauthorized-domain': return E.notAllowed;
    default: return E.generic;
  }
}

const GOOGLE_G = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

/**
 * Builds the sign-in card: one "Continue with Google" button with loading and error states.
 * portal: 'customer' or 'staff' (only changes the note). onSignedIn(user) runs after a successful sign-in.
 */
export function authCard({ portal = 'customer', lang = 'en', onSignedIn } = {}) {
  warmUpSignIn();
  const T = STR[lang] || STR.en;
  const root = h(`<div class="auth">
    <button type="button" class="btn btn-google btn-lg btn-block" data-a="google">${GOOGLE_G}<span>${esc(T.google)}</span></button>
    <div class="auth-msg notice notice-danger" role="alert" hidden></div>
    <p class="tiny muted center mt">${esc(portal === 'staff' ? T.noteStaff : T.note)}</p>
  </div>`);
  const btn = root.querySelector('[data-a="google"]');
  const msg = root.querySelector('.auth-msg');
  btn.onclick = () => busy(btn, async () => {
    msg.hidden = true;
    try {
      const cred = await signInWithGoogle();
      if (!cred) return;
      haptic('success');
      await btnSuccess(btn);
      if (onSignedIn) onSignedIn(cred.user);
    } catch (e) {
      const m = authErrorMessage(e, lang);
      if (!m) return;
      haptic('error');
      msg.textContent = m; msg.hidden = false;
      // In the Android app, show the technical reason in small print so a screenshot tells us what failed.
      if (NATIVE && e?.detail) msg.appendChild(h(`<div class="tiny" style="opacity:.75;margin-top:4px;word-break:break-word">${esc(String(e.detail).slice(0, 180))}</div>`));
    }
  });
  return root;
}
