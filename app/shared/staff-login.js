// Staff sign-in shared by the worker and admin portals: phone code, email code or Google.
import { auth, onAuthStateChanged, signInWithCustomToken, signOut, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult } from './firebase.js';
import { api, esc, h, toast, busy } from './core.js';

/**
 * Resolves with { user, staff } once a signed-in user is confirmed as active staff by the server.
 * `title` is shown on the login card. Never trusts client-side role data.
 */
export function staffSession({ title, subtitle, mount = document.body, lang = 'en' }) {
  return new Promise((resolve) => {
    let card = null;
    const te = lang === 'te';
    getRedirectResult(auth).catch(() => {});
    onAuthStateChanged(auth, async (user) => {
      if (!user) { showLogin(); return; }
      try {
        const staff = await api('/api/worker/verify-staff', { body: {} });
        card?.remove(); card = null;
        resolve({ user, staff });
      } catch (e) {
        showLogin(e.status === 403 || e.status === 404 ? (te ? 'ఈ ఖాతాకు సిబ్బంది అనుమతి లేదు. యజమానిని సంప్రదించండి.' : 'This account is not registered as active staff. Ask the store owner to add you.') : e.message);
        await signOut(auth).catch(() => {});
      }
    });

    function showLogin(error) {
      document.getElementById('boot')?.setAttribute('hidden', '');
      if (card) card.remove();
      card = h(`<div class="login-wrap"><div class="login-card">
        <div class="row gap"><img src="./assets/logo/app-icon-192.png" width="44" height="44" style="border-radius:12px" alt=""><div><h1>${esc(title)}</h1><div class="small muted">${esc(subtitle || '')}</div></div></div>
        ${error ? `<div class="notice notice-danger mt">${esc(error)}</div>` : ''}
        <div class="seg mt-l" role="tablist" style="width:100%"><button class="on grow" data-tab="phone">${te ? 'ఫోన్' : 'Phone'}</button><button class="grow" data-tab="email">Email</button></div>
        <div class="lg-body mt"></div>
        <div class="row gap mt" style="color:var(--muted);font-size:12px"><span class="grow divider"></span>or<span class="grow divider"></span></div>
        <button class="btn btn-ghost btn-block lg-google"><b style="color:#4285f4">G</b> ${te ? 'Google తో లాగిన్' : 'Sign in with Google'}</button>
        <p class="tiny muted mt center">${te ? 'యజమాని జోడించిన సిబ్బంది మాత్రమే లాగిన్ అవ్వగలరు.' : 'Only staff added by the store owner can sign in.'}</p>
      </div></div>`);
      mount.appendChild(card);
      const body = card.querySelector('.lg-body');
      const tabs = card.querySelectorAll('[data-tab]');
      tabs.forEach((b) => b.onclick = () => { tabs.forEach(x => x.classList.toggle('on', x === b)); render(b.dataset.tab); });
      card.querySelector('.lg-google').onclick = async () => {
        const p = new GoogleAuthProvider();
        try { await signInWithPopup(auth, p); } catch (e) { if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) await signInWithRedirect(auth, p); else if (e.code !== 'auth/popup-closed-by-user') toast(e.message, 'error'); }
      };
      render('phone');

      function render(kind) {
        const isPhone = kind === 'phone';
        body.innerHTML = `<label class="field"><span>${isPhone ? (te ? 'మొబైల్ నంబర్' : 'Mobile number') : 'Email'}</span><input class="lg-id" ${isPhone ? 'inputmode="numeric" maxlength="10" autocomplete="tel-national" placeholder="98765 43210"' : 'type="email" autocomplete="email" placeholder="name@example.com"'}></label>
          <button class="btn btn-primary btn-lg btn-block lg-send">${te ? 'కోడ్ పంపు' : 'Send code'}</button>`;
        const idIn = body.querySelector('.lg-id');
        const send = body.querySelector('.lg-send');
        send.onclick = () => busy(send, async () => {
          const v = idIn.value.trim();
          if (isPhone && !/^[6-9]\d{9}$/.test(v)) return toast(te ? 'సరైన మొబైల్ నంబర్ ఇవ్వండి' : 'Enter a valid 10-digit mobile number', 'warn');
          if (!isPhone && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return toast('Enter a valid email address', 'warn');
          try {
            await api(isPhone ? '/api/auth/whatsapp/send-otp' : '/api/send-email-otp', { body: isPhone ? { phone: v } : { email: v } });
            codeStep(isPhone, v);
          } catch (e) { toast(e.message, 'error', 5000); }
        });
      }
      function codeStep(isPhone, id) {
        body.innerHTML = `<p class="small">${te ? `${esc(id)} కు పంపిన 6 అంకెల కోడ్` : `Enter the 6-digit code sent to ${esc(id)}`}${isPhone ? '' : (te ? ' (ఇమెయిల్ నమోదై ఉంటే)' : ' (if this email is registered as staff)')}</p>
          <label class="field mt"><input class="otp-input lg-otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
          <button class="btn btn-primary btn-lg btn-block lg-verify">${te ? 'లాగిన్' : 'Sign in'}</button>
          <button class="link-btn mt lg-back" style="background:none;border:0;color:var(--brand);font-weight:700;cursor:pointer">← ${te ? 'వెనక్కి' : 'Back'}</button>`;
        const otp = body.querySelector('.lg-otp'); otp.focus();
        const vb = body.querySelector('.lg-verify');
        const go = () => busy(vb, async () => {
          try {
            const r = await api(isPhone ? '/api/auth/whatsapp/verify-otp' : '/api/verify-email-otp', { body: isPhone ? { phone: id, otp: otp.value.trim() } : { email: id, otp: otp.value.trim() } });
            await signInWithCustomToken(auth, r.customToken);
          } catch (e) { toast(e.message, 'error', 5000); otp.select(); }
        });
        vb.onclick = go;
        otp.addEventListener('input', () => { otp.value = otp.value.replace(/\D/g, '').slice(0, 6); if (otp.value.length === 6) go(); });
        body.querySelector('.lg-back').onclick = () => render(isPhone ? 'phone' : 'email');
      }
    }
  });
}
