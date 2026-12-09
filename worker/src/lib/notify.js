// Customer notifications: push to every device a customer turned notifications on for.

/** Sends a push to a customer's devices. `kind` 'order' respects the order-updates switch, 'offer' the offers switch. */
export async function pushToUser(ctx, uid, msg, kind = 'order') {
  if (!ctx.sendPush || !uid) return 0;
  const user = await ctx.db.get(`users/${uid}`);
  if (!user) return 0;
  const prefs = user.notificationPreferences || {};
  if (kind === 'order' && prefs.orderUpdates === false) return 0;
  if (kind === 'offer' && prefs.offersAndReminders !== true) return 0;
  const tokens = Object.values(user.fcmTokens || {}).map(v => (typeof v === 'string' ? v : v && v.token)).filter(Boolean);
  let sent = 0;
  for (const t of tokens.slice(0, 5)) {
    const r = await ctx.sendPush(t, msg).catch(() => null);
    if (r && r.ok !== false) sent++;
  }
  return sent;
}

/** Language a customer chose in the app ('en' or 'te'). */
export async function userLang(ctx, uid) {
  return (await ctx.db.get(`users/${uid}/profile/lang`).catch(() => null)) === 'te' ? 'te' : 'en';
}
