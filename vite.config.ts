import { resolve } from 'path'
import { defineConfig } from 'vite'

// Multi-page build: customer storefront, worker portal, admin portal and the static policy pages.
// Files in public/ (config.js, sw.js, manifest, icons, CNAME, .well-known) are copied as-is.
const page = (f: string) => resolve(import.meta.dirname, f)

export default defineConfig({
  base: process.env.VITE_BASE || './',
  build: {
    target: 'es2020',
    rollupOptions: {
      input: {
        main: page('index.html'),
        admin: page('admin.html'),
        worker: page('worker.html'),
        adminIndex: page('admin/index.html'),
        staffIndex: page('staff/index.html'),
        workerIndex: page('worker/index.html'),
        about: page('about-us.html'),
        contact: page('contact-us.html'),
        terms: page('terms.html'),
        privacy: page('privacy-policy.html'),
        refund: page('refund-policy.html'),
        shipping: page('shipping-policy.html'),
        deleteAccount: page('delete-account.html'),
        photoCredits: page('photo-credits.html'),
      }
    }
  },
  server: { host: '127.0.0.1' }
})
