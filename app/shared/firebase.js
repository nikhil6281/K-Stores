// Firebase client setup shared by all portals (modular SDK, bundled by Vite).
import { initializeApp } from 'firebase/app';
import { initializeAuth, connectAuthEmulator, onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithCredential, setPersistence, browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence, browserPopupRedirectResolver } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, onValue, get, query, orderByChild, equalTo, limitToLast, update, set, push, remove } from 'firebase/database';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken as getAppCheckToken } from 'firebase/app-check';

const cfg = window.APP_CONFIG || {};

export const firebaseConfig = {
  apiKey: 'AIzaSyD94vWB3NBEjSGmbO6JQ5F1t6L9Js7er8Y',
  authDomain: 'k-store-ae9dd.firebaseapp.com',
  databaseURL: 'https://k-store-ae9dd-default-rtdb.firebaseio.com',
  projectId: 'k-store-ae9dd',
  storageBucket: 'k-store-ae9dd.firebasestorage.app',
  messagingSenderId: '836118831556',
  appId: '1:836118831556:web:252f2b36309ef7ed220491'
};

const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
/** Local development against the Firebase emulators (never active on the live domain). */
export const EMULATOR = isLocal && (new URLSearchParams(location.search).get('emu') === '1' || localStorage.getItem('ss_emu') === '1');
if (EMULATOR) localStorage.setItem('ss_emu', '1');

const app = initializeApp(EMULATOR ? { ...firebaseConfig, projectId: 'demo-srisai', databaseURL: 'https://demo-srisai-default-rtdb.firebaseio.com' } : firebaseConfig);
/** True inside the Android app (Capacitor), where Google sign-in uses the native account picker. */
export const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
// In the Android app the web popup/redirect helpers are never used (Google blocks its sign-in page in
// WebViews), so Auth is created without them, as @capacitor-firebase/authentication recommends.
// On the web, Auth is set up like getAuth() (same session storage, so nobody is signed out) but without
// starting Google's sign-in helper on load: on phones that helper adds a script and a hidden page to every
// visit. warmUpSignIn() starts it when a sign-in screen is shown or the page is idle.
export const auth = NATIVE
  ? initializeAuth(app, { persistence: browserLocalPersistence })
  : initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] });
const RESOLVER = NATIVE ? undefined : browserPopupRedirectResolver;
const REDIRECT_FLAG = 'ss_auth_redirect';
let redirectP = null;
/** The result of a Google redirect sign-in (once per page). Also loads Google's sign-in helper. */
export function redirectResult() {
  if (NATIVE || EMULATOR) return Promise.resolve(null);
  if (!redirectP) { try { sessionStorage.removeItem(REDIRECT_FLAG); } catch { /* private mode */ } redirectP = getRedirectResult(auth, RESOLVER); }
  return redirectP;
}
/** True when this tab is coming back from a Google redirect sign-in. */
export function redirectPending() { try { return sessionStorage.getItem(REDIRECT_FLAG) === '1'; } catch { return false; } }
/** Start Google's sign-in helper ahead of a tap on "Continue with Google" (keeps the popup instant). */
export function warmUpSignIn() { redirectResult().catch(() => {}); }
export function googlePopup(provider) { return signInWithPopup(auth, provider, RESOLVER); }
export function googleRedirect(provider) { try { sessionStorage.setItem(REDIRECT_FLAG, '1'); } catch { /* private mode */ } return signInWithRedirect(auth, provider, RESOLVER); }
export const db = getDatabase(app);
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
}
setPersistence(auth, browserLocalPersistence).catch(() => {});

let appCheck = null;
if (!EMULATOR && cfg.appCheckSiteKey) {
  try { appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(cfg.appCheckSiteKey), isTokenAutoRefreshEnabled: true }); } catch (e) { console.warn('[appcheck]', e); }
}
export async function appCheckHeader() {
  if (!appCheck) return {};
  try { const t = await getAppCheckToken(appCheck, false); return { 'X-Firebase-AppCheck': t.token }; } catch { return {}; }
}

export const API_BASE = EMULATOR ? 'http://127.0.0.1:8787' : (cfg.workerApi || 'https://ra-store-api.chowdarynikhil095.workers.dev');

export { app, onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithCredential, ref, onValue, get, query, orderByChild, equalTo, limitToLast, update, set, push, remove };
