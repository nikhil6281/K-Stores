// Tactile feedback shared by all three apps: haptics, press ripple and button success states.
// Haptics use @capacitor/haptics inside the Android app. On the web they stay silent, apart from a
// short vibration where the browser allows one during a tap, so nothing is logged to the console.
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const native = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
export const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const WEB_PATTERN = { light: 8, medium: 14, heavy: 20, success: [10, 40, 16], warning: [18, 50, 18], error: [24, 50, 24], select: 5 };

/** kind: light | medium | heavy | success | warning | error | select */
export function haptic(kind = 'light') {
  try {
    if (native()) {
      const p = kind === 'success' ? Haptics.notification({ type: NotificationType.Success })
        : kind === 'warning' ? Haptics.notification({ type: NotificationType.Warning })
        : kind === 'error' ? Haptics.notification({ type: NotificationType.Error })
        : kind === 'select' ? Haptics.selectionChanged()
        : Haptics.impact({ style: kind === 'heavy' ? ImpactStyle.Heavy : kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light });
      p?.catch?.(() => {});
      return;
    }
    // Browsers only allow vibration during a user gesture; asking at other times logs a warning.
    if (typeof navigator.vibrate === 'function' && navigator.userActivation?.isActive) navigator.vibrate(WEB_PATTERN[kind] ?? 8);
  } catch { /* haptics are a nicety: never let them break a tap */ }
}

/** Briefly shows a check mark on a button (after a successful action, before navigating). */
export function btnSuccess(btn, ms = 650) {
  if (!btn || !btn.isConnected) return Promise.resolve();
  btn.classList.add('is-done');
  const mark = document.createElement('span');
  mark.className = 'btn-check';
  mark.setAttribute('aria-hidden', 'true');
  mark.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  btn.append(mark);
  return new Promise((res) => setTimeout(() => { mark.remove(); btn.classList.remove('is-done'); res(); }, reducedMotion() ? 250 : ms));
}

/** Pop animation, e.g. for the cart badge when an item is added. */
export function pop(el) {
  if (!el || reducedMotion()) return;
  el.classList.remove('pop');
  void el.offsetWidth; // restart the animation
  el.classList.add('pop');
}

// Which elements get the press ripple and which haptic they fire on tap.
const PRESSABLE = '.btn, .icon-btn, .chip, .qty-btn, .add-btn, .nav-tab, .link-btn, [data-press]';
let installed = false;

/** Installs the app-wide press feedback once: ripple on press and light haptics on marked controls. */
export function installTactile() {
  if (installed) return; installed = true;
  document.documentElement.classList.add('tactile');
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.(PRESSABLE);
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true' || reducedMotion()) return;
    if (el.classList.contains('link-btn')) return; // text links: press scale only
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 1.6;
    const ink = document.createElement('span');
    ink.className = 'ripple';
    ink.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    el.append(ink);
    ink.addEventListener('animationend', () => ink.remove(), { once: true });
    setTimeout(() => ink.remove(), 900);
  }, { passive: true });
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('[data-haptic]');
    if (el && !el.disabled) haptic(el.dataset.haptic || 'light');
  }, { capture: true, passive: true });
}
