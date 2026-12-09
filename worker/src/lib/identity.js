// Firebase Auth admin calls (Identity Toolkit REST) used by the API.
// The same code runs in production (service-account token) and against the Auth emulator in tests.

/**
 * base: e.g. https://identitytoolkit.googleapis.com/v1/projects/<projectId>
 * authHeader: async () => 'Bearer <token>'
 */
export function createIdentity({ base, authHeader, fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  async function call(path, body) {
    const r = await fetchImpl(`${base}/${path}`, {
      method: 'POST',
      headers: { Authorization: await authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`identity ${path} ${r.status} ${d?.error?.message || ''}`.trim());
    return d;
  }
  const lookupByEmail = async (email) => (await call('accounts:lookup', { email: [email] })).users?.[0] || null;

  return {
    /** uid of the Firebase user with this email, or null. */
    async findUserByEmail(email) {
      const u = await lookupByEmail(email);
      return u ? u.localId : null;
    },
    async getUser(uid) {
      return (await call('accounts:lookup', { localId: [uid] })).users?.[0] || null;
    },
    /**
     * Used after the person proved they own the email (correct emailed code).
     * Existing account (Google or password): same uid, so orders and addresses stay together.
     * If that account's email was never verified, a password on it may have been set by someone
     * else, so the password is removed and old sessions are signed out; the owner can set a new
     * one with "Forgot password".
     */
    async lookupOrCreateEmailUser(email) {
      const u = await lookupByEmail(email);
      if (u) {
        if (!u.emailVerified) {
          const hasPassword = !!u.passwordHash || (u.providerUserInfo || []).some(p => p.providerId === 'password');
          await call('accounts:update', {
            localId: u.localId, emailVerified: true,
            ...(hasPassword ? { deleteAttribute: ['PASSWORD'], validSince: String(Math.floor(now() / 1000)) } : {})
          });
        }
        return { uid: u.localId, created: false };
      }
      const d = await call('accounts', { email, emailVerified: true });
      return { uid: d.localId, created: true };
    },
    async deleteUser(uid) {
      await call('accounts:delete', { localId: uid });
    }
  };
}
