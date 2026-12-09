// Firebase Auth admin calls (Identity Toolkit REST) used by the API.
// The same code runs in production (service-account token) and against the Auth emulator in tests.

/**
 * base: e.g. https://identitytoolkit.googleapis.com/v1/projects/<projectId>
 * authHeader: async () => 'Bearer <token>'
 */
export function createIdentity({ base, authHeader, fetchImpl = (...a) => fetch(...a) }) {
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
    async deleteUser(uid) {
      await call('accounts:delete', { localId: uid });
    }
  };
}
