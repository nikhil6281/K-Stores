// Staff sign-in shared by the worker (/worker) and admin (/admin) portals.
// Continue with Google only (see auth-ui.js). There is no public sign-up:
// the server decides who is staff, and each portal decides which staff roles it accepts.
// Anyone else is signed out at once and shown "Unauthorized access".
import { auth, NATIVE, onAuthStateChanged, signOut, redirectResult, redirectPending } from './firebase.js';
import { api, esc, h } from './core.js';
import { authCard, authErrorMessage } from './auth-ui.js';

const UNAUTH = {
  en: { title: 'Unauthorized access', notStaff: 'This account is not registered as active Sri Sai staff. Ask the store owner to add your email in Admin → Staff.', role: (r, p) => `Your role (${r}) cannot use the ${p}.` },
  te: { title: 'అనుమతి లేదు', notStaff: 'ఈ ఖాతా శ్రీ సాయి సిబ్బందిగా నమోదు కాలేదు. మీ ఇమెయిల్‌ను Admin → Staff లో జోడించమని యజమానిని అడగండి.', role: (r, p) => `మీ పాత్ర (${r}) ${p} వాడలేదు.` }
};

/**
 * Resolves with { user, staff } once a signed-in user is confirmed by the server as active staff
 * and `allow(staff)` accepts their role. Nothing of the portal is drawn before that, so a refresh
 * shows only the loading screen until Firebase restores the session.
 * Never trusts client-side role data: staff comes from /api/worker/verify-staff.
 */
export function staffSession({ title, subtitle, mount = document.body, lang = 'en', portalName = 'this portal', allow = () => true, otherPortal = null }) {
  const U = UNAUTH[lang] || UNAUTH.en;
  return new Promise((resolve) => {
    let card = null;
    let pendingError = null; // shown after the sign-out we trigger ourselves
    if (!NATIVE && redirectPending()) redirectResult().catch((e) => { const m = authErrorMessage(e, lang); if (m) showLogin({ text: m }); });

    onAuthStateChanged(auth, async (user) => {
      if (!user) { showLogin(pendingError); pendingError = null; return; }
      setChecking(true);
      let staff;
      try {
        staff = await api('/api/worker/verify-staff', { body: {} });
      } catch (e) {
        const unauthorized = e.status === 403 || e.status === 404;
        return reject(unauthorized ? { title: U.title, text: U.notStaff } : { text: e.message }, unauthorized);
      }
      if (!allow(staff)) return reject({ title: U.title, text: U.role(staff.roleLabel || staff.role, portalName), link: otherPortal }, true);
      card?.remove(); card = null;
      resolve({ user, staff });
    });

    async function reject(err, unauthorized) {
      // A network or server error is not a verdict on the account: keep the session and offer a retry.
      if (!unauthorized) { showLogin({ ...err, retry: true }); return; }
      // Unauthorized accounts are signed out straight away; the sign-out redraws the login with this message.
      pendingError = err;
      try { await signOut(auth); } catch { pendingError = null; showLogin(err); }
    }

    function setChecking(on) {
      if (!card) return;
      card.querySelector('.lg-checking').hidden = !on;
      card.querySelector('.lg-auth').hidden = on;
    }

    function showLogin(err) {
      document.getElementById('boot')?.setAttribute('hidden', '');
      if (card) card.remove();
      card = h(`<div class="login-wrap"><div class="login-card">
        <div class="row gap"><img src="./assets/logo/app-icon-192.png" width="44" height="44" style="border-radius:12px" alt=""><div><h1>${esc(title)}</h1><div class="small muted">${esc(subtitle || '')}</div></div></div>
        ${err ? `<div class="notice notice-danger mt" role="alert">${err.title ? `<b>${esc(err.title)}</b><br>` : ''}${esc(err.text)}${err.link ? ` <a href="${esc(err.link.href)}">${esc(err.link.label)}</a>` : ''}${err.retry ? ` <button type="button" class="link-btn lg-retry">${lang === 'te' ? 'మళ్ళీ ప్రయత్నించండి' : 'Try again'}</button>` : ''}</div>` : ''}
        <div class="lg-auth mt-l"></div>
        <div class="lg-checking center mt-l" hidden><span class="spinner" aria-hidden="true"></span> <span class="small muted">${lang === 'te' ? 'తనిఖీ చేస్తున్నాము…' : 'Checking your access…'}</span></div>
      </div></div>`);
      card.querySelector('.lg-auth').appendChild(authCard({ portal: 'staff', lang }));
      card.querySelector('.lg-retry')?.addEventListener('click', () => location.reload());
      mount.appendChild(card);
    }
  });
}
