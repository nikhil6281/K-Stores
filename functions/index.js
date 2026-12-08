/**
 * Cloud Functions for Sri Sai (Anantapur, Andhra Pradesh)
 * Region: asia-south1 (Mumbai) / default
 * Realtime Database triggers for Push Notifications & Scheduled Marketing Automation
 */

const functions = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.database();

// ============================================================================
// I18N MESSAGES (ALL IN ENGLISH AS PER REQUIREMENT 5)
// ============================================================================

const NOTIF_MESSAGES = {
  placedTitle: 'Order Placed ✅',
  placedBody: (id, total, slot) => `Order #${id} Placed (₹${total}).${slot ? ` Scheduled: ${slot}.` : ''}`,
  acceptedTitle: 'Order Accepted 👍',
  acceptedBody: (id) => `Order #${id} Accepted. Packing starts soon at Sri Sai.`,
  packedTitle: 'Order Packed 📦',
  packedBody: (id) => `Order #${id} Packed and ready for the rider.`,
  outForDeliveryTitle: 'Order Out for Delivery 🛵',
  outForDeliveryBody: (id) => `Order #${id} Out for Delivery. Share your 6-digit delivery code only after you receive your items.`,
  deliveredTitle: 'Order Delivered ✅',
  deliveredBody: (id) => `Order #${id} Delivered. Thank you for shopping with Sri Sai!`,
  cancelledTitle: 'Order Cancelled ❌',
  cancelledBody: (id, isPaid) => `Order #${id} Cancelled.${isPaid ? ' The store will contact you about your earlier online payment.' : ''}`,
  
  // Marketing offers (All in English)
  reorderReminderTitle: 'Running low? 🛒',
  reorderReminderBody: 'Reorder your last grocery items from Sri Sai in one tap.',
  backInStockTitle: 'Back in Stock! 🥦',
  backInStockBody: (name) => `${name} is back in stock at Sri Sai! Order now for fresh delivery.`,
  priceDropTitle: 'Price Drop Alert! 🏷️',
  priceDropBody: (name, price) => `Price dropped on ${name}! Now only ₹${price} at Sri Sai.`,
  winBackTitle: 'We miss you at Sri Sai! 🛍️',
  winBackBody: 'Enjoy fast doorstep grocery delivery in Anantapur. Tap to browse fresh items.'
};

// ============================================================================
// HELPER: SEND PUSH NOTIFICATION VIA FCM (ALL IN ENGLISH)
// ============================================================================

async function sendFcmToUser(uid, payload, options = {}) {
  try {
    const tokensSnap = await db.ref(`users/${uid}/fcmTokens`).once('value');
    const tokensObj = tokensSnap.val();
    if (!tokensObj) return { sentCount: 0, removedCount: 0 };

    const tokenEntries = Object.entries(tokensObj);
    const tokens = tokenEntries.map(([k, v]) => (typeof v === 'string' ? v : v.token)).filter(Boolean);
    if (!tokens.length) return { sentCount: 0, removedCount: 0 };

    const message = {
      tokens: tokens,
      notification: {
        title: payload.title,
        body: payload.body
      },
      data: {
        title: payload.title,
        body: payload.body,
        url: payload.url || './',
        orderId: payload.orderId ? String(payload.orderId) : '',
        offerId: payload.offerId ? String(payload.offerId) : '',
        tag: options.tag || (payload.orderId ? `sri-sai-order-${payload.orderId}` : 'sri-sai-notif'),
        type: payload.type || 'order_update'
      },
      webpush: {
        fcmOptions: {
          link: payload.url || './'
        },
        notification: {
          title: payload.title,
          body: payload.body,
          icon: './assets/logo/app-icon-192.png?v=2',
          badge: './assets/logo/badge-96.png?v=2',
          tag: options.tag || (payload.orderId ? `sri-sai-order-${payload.orderId}` : 'sri-sai-notif'),
          renotify: true,
          requireInteraction: false
        }
      }
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    let removedCount = 0;

    // Prune invalid or expired tokens automatically
    const badTokens = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success && resp.error) {
        const code = resp.error.code;
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          badTokens.push(tokenEntries[idx][0]);
        }
      }
    });

    if (badTokens.length > 0) {
      const updates = {};
      badTokens.forEach(k => {
        updates[`users/${uid}/fcmTokens/${k}`] = null;
      });
      await db.ref().update(updates);
      removedCount = badTokens.length;
    }

    return { sentCount: response.successCount, removedCount };
  } catch (err) {
    console.error(`[FCM] Error sending to user ${uid}:`, err);
    return { error: err.message };
  }
}

// ============================================================================
// ORDER STATUS CHANGE TRIGGER
// ============================================================================

// Order status notifications are sent by the API (worker/src) at each status change.
// The former onOrderStatusChanged trigger was removed to avoid duplicate notifications.

// ============================================================================

function isWithinMarketingHoursIST() {
  const nowUtc = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const nowIst = new Date(nowUtc.getTime() + istOffsetMs);
  const istHour = nowIst.getUTCHours();
  if (istHour < 8 || istHour >= 20) {
    return false;
  }
  return true;
}

async function sendOfferIfEligible(uid, offerPayload, userRecord, userOrders) {
  const prefs = (userRecord && userRecord.notificationPreferences) || {};
  if (prefs.offersAndReminders !== true) { // offers are opt-in only
    return { sent: false, reason: 'user_opted_out' };
  }

  const now = Date.now();
  const lastSent = prefs.lastOfferSentAt || 0;

  // Anti-annoyance rules engine (max 1/day, max 3/week, no active orders, no delivery within 24h, 4 unopened pause)
  const offersLastDay = (userRecord && userRecord.offerHistory ? Object.values(userRecord.offerHistory).filter(h => now - new Date(h.sentAt).getTime() < 24 * 60 * 60 * 1000).length : (now - lastSent < 24 * 60 * 60 * 1000 ? 1 : 0));
  if (offersLastDay >= 1) {
    return { sent: false, reason: 'max_1_per_day' };
  }
  const offersLastWeek = userRecord && userRecord.offerHistory ? Object.values(userRecord.offerHistory).filter(h => now - new Date(h.sentAt).getTime() < 7 * 24 * 60 * 60 * 1000).length : 0;
  if (offersLastWeek >= 3) {
    return { sent: false, reason: 'max_3_per_week' };
  }
  const hasActiveOrder = userOrders.some(o => ['placed', 'accepted', 'packed', 'out_for_delivery'].includes(o.status));
  if (hasActiveOrder) {
    return { sent: false, reason: 'has_active_order' };
  }
  const twentyFourHoursAgo = now - 24 * 60 * 60 * 1000;
  const recentDelivered = userOrders.some(o => o.status === 'delivered' && new Date(o.createdAt).getTime() > twentyFourHoursAgo);
  if (recentDelivered) {
    return { sent: false, reason: 'delivered_within_24h' };
  }
  const consecutiveUnopened = prefs.consecutiveUnopenedOffers || 0;
  if (consecutiveUnopened >= 4) {
    return { sent: false, reason: 'paused_unopened' };
  }

  const result = await sendFcmToUser(uid, offerPayload, { tag: `sri-sai-offer-${offerPayload.type}` });
  if (result && result.sentCount > 0) {
    await db.ref(`users/${uid}/notificationPreferences`).update({
      lastOfferSentAt: now
    });
    await db.ref(`users/${uid}/offerHistory`).push({
      type: offerPayload.type,
      title: offerPayload.title,
      body: offerPayload.body,
      sentAt: new Date().toISOString()
    });
    return { sent: true };
  }

  return { sent: false, reason: 'no_tokens_or_failed' };
}

exports.hourlyOffersJob = functions.pubsub.schedule('every 1 hours')
  .timeZone('Asia/Kolkata')
  .onRun(async (context) => {
    if (!isWithinMarketingHoursIST()) {
      return null;
    }

    const settingsSnap = await db.ref('settings/marketingAutomationsEnabled').once('value');
    if (settingsSnap.val() === false) {
      return null;
    }

    const [usersSnap, ordersSnap, productsSnap] = await Promise.all([
      db.ref('users').once('value'),
      db.ref('orders').once('value'),
      db.ref('products').once('value')
    ]);

    const users = usersSnap.val() || {};
    const allOrders = Object.values(ordersSnap.val() || {});
    const products = productsSnap.val() || {};
    const now = Date.now();
    const t = NOTIF_MESSAGES;

    for (const [uid, userRecord] of Object.entries(users)) {
      const userOrders = allOrders.filter(o => o.uid === uid);
      if (!userOrders.length) continue;

      userOrders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const lastOrder = userOrders[0];
      const lastOrderTime = new Date(lastOrder.createdAt).getTime() || 0;
      const daysSinceLastOrder = (now - lastOrderTime) / (1000 * 60 * 60 * 24);

      // Trigger 1: 5-Day Reorder Reminder
      if (daysSinceLastOrder >= 5 && daysSinceLastOrder < 6 && lastOrder.status === 'delivered') {
        await sendOfferIfEligible(uid, {
          type: 'reorder_reminder',
          title: t.reorderReminderTitle,
          body: t.reorderReminderBody,
          url: './#orders'
        }, userRecord, userOrders);
        continue;
      }

      // Trigger 2: 21-Day Win-Back Offer
      if (daysSinceLastOrder >= 21 && daysSinceLastOrder < 22) {
        await sendOfferIfEligible(uid, {
          type: 'win_back_21d',
          title: t.winBackTitle,
          body: t.winBackBody,
          url: './'
        }, userRecord, userOrders);
        continue;
      }

      // Trigger 3: Back-in-Stock Alert
      if (lastOrder.items && Array.isArray(lastOrder.items)) {
        for (const item of lastOrder.items) {
          const prod = products[item.productId || item.id];
          if (prod && prod.inStock === true && prod.stockUpdatedAt) {
            const stockUpdatedTime = new Date(prod.stockUpdatedAt).getTime();
            if (stockUpdatedTime > lastOrderTime && (now - stockUpdatedTime) < 24 * 60 * 60 * 1000) {
              await sendOfferIfEligible(uid, {
                type: 'back_in_stock',
                title: t.backInStockTitle,
                body: t.backInStockBody(prod.name),
                url: `./?cat=${encodeURIComponent(prod.category || '')}`
              }, userRecord, userOrders);
              break;
            }
          }
        }
      }
    }

    return null;
  });

// ============================================================================
// OWNER BROADCAST OFFER (admin.html -> Settings)
// ============================================================================

exports.sendBroadcastOffer = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Admin authentication required.');
  }

  const adminSnap = await db.ref(`admins/${context.auth.uid}`).once('value');
  if (adminSnap.val() !== true) {
    throw new functions.https.HttpsError('permission-denied', 'Only owner account can broadcast offers.');
  }

  const { title, message, categoryId, audience } = data;
  if (!title || !message) {
    throw new functions.https.HttpsError('invalid-argument', 'Title and message are required.');
  }

  const [usersSnap, ordersSnap] = await Promise.all([
    db.ref('users').once('value'),
    db.ref('orders').once('value')
  ]);

  const users = usersSnap.val() || {};
  const allOrders = Object.values(ordersSnap.val() || {});
  const now = Date.now();
  const fourteenDaysAgo = now - (14 * 24 * 3600 * 1000);

  let sentCount = 0;
  let skippedCount = 0;

  for (const [uid, userRecord] of Object.entries(users)) {
    const userOrders = allOrders.filter(o => o.uid === uid);
    const hasOrderLast14Days = userOrders.some(o => new Date(o.createdAt).getTime() > fourteenDaysAgo);

    if (audience === 'active14' && !hasOrderLast14Days) continue;
    if (audience === 'inactive14' && hasOrderLast14Days) continue;

    const offerUrl = categoryId ? `./?cat=${encodeURIComponent(categoryId)}` : './';
    const result = await sendOfferIfEligible(uid, {
      type: 'owner_broadcast',
      title: title,
      body: message,
      url: offerUrl
    }, userRecord, userOrders);

    if (result.sent) {
      sentCount++;
    } else {
      skippedCount++;
    }
  }

  return { success: true, sentCount, skippedCount };
});

// ============================================================================
// EMAIL SIGN-IN
// Email sign-in codes are issued by the API (/api/send-email-otp), not by Cloud Functions.
