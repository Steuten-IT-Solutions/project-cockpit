// Nuxt configuration of the new cockpit. See README.md in this folder for the layout.
export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  modules: ['@nuxt/ui', '@nuxt/eslint', 'nuxt-security'],
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  telemetry: false,

  app: {
    head: {
      htmlAttrs: { lang: 'de' },
      title: 'Cockpit',
      meta: [{ name: 'robots', content: 'noindex, nofollow' }, { name: 'color-scheme', content: 'light dark' }, { name: 'apple-mobile-web-app-title', content: 'Steuten IT Solutions' }],
      // Installable on the phone's home screen (needed for push on iPhones). Chrome installs
      // the app only when the manifest names PNG icons of 192 and 512 px; iPhones take the
      // apple-touch-icon instead.
      link: [
        { rel: 'manifest', href: '/manifest.webmanifest' },
        { rel: 'icon', href: '/logo-s.svg', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
    },
  },

  // Server-only settings. In production every value comes from an environment
  // variable with the NUXT_ prefix (e.g. NUXT_APP_KEY, NUXT_DATABASE_URL); nothing
  // secret is ever committed. See .env.example.
  runtimeConfig: {
    appKey: '',
    databaseUrl: '',
    session: {
      idleTimeout: 2 * 60 * 60,
      absoluteTimeout: 12 * 60 * 60,
      // "Auf diesem Gerät angemeldet bleiben": logged out after 14 days without use, and in any
      // case 30 days after the login (then password and code again).
      rememberIdleTimeout: 14 * 24 * 60 * 60,
      rememberAbsoluteTimeout: 30 * 24 * 60 * 60,
    },
    // true behind HTTPS: cookies get the __Host- prefix and the Secure flag.
    secureCookies: true,
    // The sections of the PHP cockpit's config.php. Validated by server/lib/config.ts;
    // a section is off while its first value is empty.
    baseUrl: '',
    timezone: 'Europe/Berlin',
    setupToken: '',
    github: { clientId: '', privateKeyFile: '', accounts: '', apiBase: '' },
    vercel: { token: '', teamId: '', apiBase: '', billing: '' },
    statusReports: { org: '' },
    alerts: { email: '', from: '' },
    push: { privateKeyFile: '', subject: '' },
    releases: { repo: '', webhookSecret: '' },
    // graphLogin/graphApi: Microsoft's addresses; only the integration tests change them.
    mail: { sendmail: '', graphLogin: '', graphApi: '' },
    // The ERP's e-invoice engine: PHP binary and the folder with bin/invoice.php and vendor/.
    // Empty: 'php' from PATH and the folder above the app (on the server <app>/node/..).
    // vatCheckUrl: the BZSt's eVatR query address for checking customers' EU VAT ids. Empty:
    // the real one (server/lib/erp/vatIdCheck.ts); the integration tests point it at a fake.
    erp: { phpBinary: '', phpDir: '', vatCheckUrl: '' },
    // Folder with the SQL migrations, shared with the PHP cockpit. Empty: ../migrations.
    migrationsDir: '',
    // false: the 15-minute background jobs do nothing (tests, the rehearsal on a copy of
    // the database, which must not send alert e-mails). The refresh button still works.
    scheduledJobs: true,
    // Host name of the status subdomain (e.g. status.steuten-it-solutions.de). When set, the
    // receiver (server/routes/_receiver) answers only requests for that host.
    receiverHost: '',
    // Packages of the company apps (server/lib/updates). dir: a folder the service may write to, outside
    // the application. publicKey: the template's release key (packages/core/src/Update/TrustedKeys.php,
    // key id aebdd356); public, so it may stand here. Only the tests change it.
    updates: { dir: '/var/lib/cockpit/updates', publicKey: 'T6zjtb7wIuorlpwev2Z1o7XPPf/1gorAr18W2LZGLeo=' },
    // The contact and order forms of the company website (server/routes/_website). They answer
    // only for this host name; the messages go from contactFrom to contactTo (sendmail or Microsoft 365).
    website: {
      host: 'www.steuten-it-solutions.de',
      contactTo: 'info@steuten-it-solutions.de',
      contactFrom: 'Webseite Steuten IT Solutions <noreply@steuten-it-solutions.de>',
    },
  },

  // Close to the PHP cockpit's policy (src/Security/Headers.php), with two
  // deliberate differences:
  // - Scripts: Nuxt needs small inline bootstrap scripts. They are allowed by a
  //   per-response nonce ('strict-dynamic'), never by 'unsafe-inline'.
  // - Styles: the UI components set style attributes and add style elements at
  //   runtime, which a nonce cannot cover. Styles therefore allow 'unsafe-inline'.
  //   Injected CSS cannot run code; scripts stay strict.
  security: {
    nonce: true,
    ssg: false,
    sri: true,
    headers: {
      contentSecurityPolicy: {
        'default-src': ["'self'"],
        'script-src': ["'self'", "'nonce-{{nonce}}'", "'strict-dynamic'"],
        'script-src-attr': ["'none'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'font-src': ["'self'"],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'form-action': ["'self'"],
        'base-uri': ["'none'"],
        'object-src': ["'none'"],
        'upgrade-insecure-requests': false,
      },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: 'same-origin',
      referrerPolicy: 'no-referrer',
      strictTransportSecurity: { maxAge: 31536000, includeSubdomains: false },
      xContentTypeOptions: 'nosniff',
      xFrameOptions: 'DENY',
      permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
    },
    // The cockpit has its own CSRF token check (server/middleware/session.ts).
    csrf: false,
    // Off: it rejects any request body containing "<" or similar (a note like "Preis < 10 €"
    // got 400), and it reads the body before the receiver can check its signature. Output is
    // escaped by Vue everywhere (no v-html) and the CSP forbids inline scripts.
    xssValidator: false,
    rateLimiter: false,
    // Same-origin only: no Access-Control-Allow-Origin header at all.
    corsHandler: false,
    requestSizeLimiter: { maxRequestSizeInBytes: 1_000_000, maxUploadFileRequestInBytes: 8_000_000 },
  },

  routeRules: {
    '/**': { headers: { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } },
    // "Katalog" is called "Artikel" since #49; old bookmarks still work.
    '/erp/catalog': { redirect: '/erp/articles' },
    // The ERP's overview became the start page "/" when the ERP turned into the main application.
    '/erp': { redirect: '/' },
    // The offline page (public/offline.html), kept on the device by the service worker. It is a
    // static file, and nuxt-security sets its policy only on pages Nuxt renders, so it gets its
    // own strict one here: its single script and style file by address, nothing inline, nothing
    // from other hosts. The kept copy on the device carries the same header.
    '/offline.html': {
      headers: {
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; "
          + "manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
      },
    },
    // drop_file of the MCP server (server/lib/mcp/inbox.ts) sends a file of up to 7.5 MB as base64 (a third more).
    '/mcp': { security: { requestSizeLimiter: { maxRequestSizeInBytes: 10_500_000, maxUploadFileRequestInBytes: 8_000_000 } } },
    // Bug reports carry a screenshot of up to 2 MB as base64 (the receiver checks its own limits).
    '/_receiver/**': { security: { requestSizeLimiter: { maxRequestSizeInBytes: 3_100_000, maxUploadFileRequestInBytes: 3_100_000 } } },
  },

  // The metadata documents of the MCP server's OAuth (server/mcp). Nitro does not scan
  // directories whose name starts with a dot, so these are registered here.
  serverHandlers: [
    { route: '/.well-known/oauth-protected-resource', handler: '~~/server/mcp/protectedResource.ts' },
    { route: '/.well-known/oauth-protected-resource/mcp', handler: '~~/server/mcp/protectedResource.ts' },
    { route: '/.well-known/oauth-authorization-server', handler: '~~/server/mcp/authorizationServer.ts' },
  ],

  build: {
    // vue-router 5 reads the compile-time flag __VUE_OPTIONS_API__. Externalised in the
    // server bundle, nothing replaces it and every page render fails; bundled, Nitro does.
    transpile: ['vue-router'],
  },

  nitro: {
    // Listen on localhost only; Apache terminates TLS and forwards (see README).
    preset: 'node-server',
    // The background jobs (server/tasks/cockpit/jobs.ts) run inside the Node process every
    // 15 minutes, like the PHP cron job did. The database lock keeps runs from overlapping.
    experimental: { tasks: true },
    scheduledTasks: { '*/15 * * * *': ['cockpit:jobs'] },
  },

  ui: {
    // No web fonts from third parties; the system font stack is enough.
    fonts: false,
  },

  eslint: {
    config: { stylistic: false },
  },
})
