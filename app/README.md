# Cockpit (Nuxt)

The new cockpit, built with [Nuxt](https://nuxt.com) (Vue 3, TypeScript). It replaces the
PHP cockpit in the repository root on one cutover day; until then the PHP cockpit stays in
production unchanged. This app's build is deployed alongside, but serves nothing before the
cutover (see "Deployment" below). The plan is in the project's planning document
"Cockpit-Neuentwicklung in Nuxt".

Both cockpits share the same MariaDB database and the same `app_key`, so accounts, TOTP
enrolments, recovery codes and all data carry over without any conversion.

## How Nuxt is organised

Nuxt finds most files by their folder, so there are few imports and no route table.

```
app/                  everything that runs in the browser (and is rendered on the server first)
  app.vue             root component: the Nuxt UI wrapper around every page
  layouts/default.vue frame of every page: sidebar (wide screens) or tab bar (phones), search, logout
  pages/              one file per URL: pages/index.vue is "/", pages/login/code.vue is "/login/code"
  middleware/         runs before a page opens: auth.global.ts sends logged-out visitors to /login
  composables/        shared functions for pages, e.g. useCockpitSession()
  plugins/            run once when the app starts
server/               runs only on the server (Nitro)
  api/                one file per API endpoint: api/login.post.ts answers POST /api/login
  middleware/         runs before every request: session.ts loads the session and checks CSRF
  utils/              helpers available in every server file without an import
  lib/                plain TypeScript (crypto, TOTP, passwords, sessions), imported explicitly and unit-tested
  database/schema.ts  the tables, described for typed queries (the SQL itself is in ../migrations)
shared/types/         types used by both sides
test/unit/            tests of server/lib, including fixtures written by the PHP cockpit
test/integration/     the built server against a real database
nuxt.config.ts        modules, security headers, runtime settings
```

A page is a Vue single-file component: `<script setup lang="ts">` holds the logic, `<template>`
the HTML. Values in `{{ … }}` and bound attributes are escaped by Vue automatically. The UI
components (`UButton`, `UCard`, `UInput`, …) come from [Nuxt UI](https://ui.nuxt.com); the
styling uses Tailwind classes. Text in the interface is German and addresses the user with "du".

## Local development

Needs Node.js 24 and a MariaDB with the migrations from `../migrations` applied (for example by
running the PHP cockpit's `php cron/run.php` once with a local `config/config.php`).

```bash
cd app
npm ci
cp .env.example .env      # fill in NUXT_APP_KEY, NUXT_DATABASE_URL, NUXT_SECURE_COOKIES=false
npm run dev               # http://localhost:3000
```

Checks, also run by CI (`.github/workflows/app.yml`):

```bash
npm run check             # lint, types, unit tests
npm run build
TEST_DATABASE_URL=mysql://user:pass@127.0.0.1:3306/cockpit_test npm run test:integration
```

The integration tests drop and recreate the database named in `TEST_DATABASE_URL`, apply every
migration and log in through the built server. Never point them at real data.

## Configuration

Only environment variables, never committed (see `.env.example`):

| Variable | Meaning |
| --- | --- |
| `NUXT_APP_KEY` | The `app_key` from the PHP cockpit's `config.php`. Decrypts TOTP secrets, keys the hashes of IPs and recovery codes. |
| `NUXT_DATABASE_URL` | `mysql://user:password@host:3306/database` |
| `NUXT_SECURE_COOKIES` | `true` in production (cookie `__Host-cockpit-session`, Secure); `false` only for local http |
| `NUXT_SESSION_IDLE_TIMEOUT`, `NUXT_SESSION_ABSOLUTE_TIMEOUT` | Optional, seconds; default 2 h and 12 h like the PHP cockpit |
| `NUXT_SESSION_REMEMBER_IDLE_TIMEOUT`, `NUXT_SESSION_REMEMBER_ABSOLUTE_TIMEOUT` | Optional, seconds; default 14 and 30 days. Apply when "Auf diesem Gerät angemeldet bleiben" was ticked at the login |

## Security

The same rules as the PHP cockpit, checked by the integration tests:

- **Login:** password (Argon2id; bcrypt hashes from an old host are accepted and replaced), then
  a TOTP code or a single-use recovery code. 5 failures per account or 20 per IP within 15 minutes
  block further attempts. Every login, failure and logout goes to `auth_events` with a keyed hash
  of the IP.
- **Users and roles:** roles `super` (everything), `sales` (Verkauf) and `purchasing` (Einkauf),
  several per user (`users.roles`). `server/middleware/session.ts` checks the area of every API
  route before it runs (`server/lib/access.ts`; unlisted routes need super, and a unit test lists
  every route file). Super users create users in Einstellungen → Benutzer; the user sets password
  and TOTP through a one-time link valid for 48 hours (`user_invitations`, token stored as
  SHA-256). Disabling ends the sessions at once. The last active super user cannot be disabled,
  demoted or reset, and nobody can do that to themselves. The PHP cockpit (rollback only) knows
  no roles: there every set-up user, disabled ones included, could do everything.
- **Sessions:** stored in `web_sessions`; the cookie holds a random token, the table only its
  SHA-256. New token on every login step, 2 h idle and 12 h absolute timeout, deleted on logout.
  Cookie `HttpOnly`, `SameSite=Lax` (Strict cookies are left off when Android starts the installed
  app, which logged users out), `Secure` with the `__Host-` prefix. With "Auf diesem Gerät
  angemeldet bleiben" (ticked by default only in the installed app) the session lasts 14 days idle
  and 30 days absolute, and the cookie gets a matching `Max-Age`, so it survives closing the app;
  the server enforces both timeouts itself. A new full login (password and code) is needed after that.
- **CSRF:** every request that changes something needs the session's token in `X-CSRF-Token`,
  and a foreign `Origin` is refused.
- **Headers:** a strict Content Security Policy. Scripts only from the own origin plus Nuxt's
  bootstrap scripts, which carry a per-response nonce. Styles allow `'unsafe-inline'`, because
  the UI components set style attributes at runtime; injected CSS cannot run code. Framing is
  forbidden, no CORS, `no-store`, `noindex`.
- **Offline:** the service worker (`public/sw.js`) keeps only the static page
  `public/offline.html` (with its script, style and logo) on the device and shows it when a page
  cannot load for lack of network. Pages and data are never cached. On that page receipts can be
  photographed; they stay in the device's IndexedDB until the app, online and logged in, sends
  them to `POST /api/erp/incoming/offline` (`app/components/OfflineSync.vue`). They then wait on
  *Eingangsrechnungen* like mailbox attachments. The page gets its own strict policy in
  `nuxt.config.ts` (static files get none from nuxt-security). Raise `OFFLINE_CACHE` in `sw.js`
  whenever one of the offline files changes.
- **Client IP:** Node listens on localhost only; behind Apache the last `X-Forwarded-For` entry
  is used, which Apache appends and a client cannot forge.

## Status

Everything the PHP cockpit does is rebuilt and tested; the cutover is prepared and waits for the
owner's go.

| Part | State |
| --- | --- |
| Login, logout, sessions, security headers, setup page for the first account | done |
| Dashboard, projects, Vercel, releases, costs, installations, alerts, push | done |
| Background jobs every 15 minutes (today `cron/run.php`) and the refresh button | done |
| Receivers on the status subdomain (status reports, bug reports, GitHub webhook) | done |
| Deployment, server setup (systemd, Apache), rehearsal, cutover and rollback | done, not yet run on the server |

Known, accepted differences from the PHP cockpit:

- JSON numbers like `5.0` count as whole numbers in JavaScript; PHP treats them as decimals and
  refused them where a whole number is required. The company apps never send `5.0`.
- The cron status shows `node 24.x` instead of the PHP version.
- The MCP probe (`/mcp`, `/.well-known/oauth-protected-resource`) is not carried over: it only
  tested the old webspace. The MCP server is built in this app (see "MCP server" below).

## ERP

Sales and invoicing without bookkeeping, under `/erp` (pages in `app/pages/erp`, API in
`server/api/erp`, logic in `server/lib/erp`, rules shared with the pages in
`shared/lib/erp.ts`). Tables: migrations `0013` to `0018`, bank statements `0059` and `0066`.

| Module | What it does |
| --- | --- |
| Invoices | Drafts with positions from the catalog (shown as "Artikel"); finalizing assigns the next number (R-2026-0001), freezes seller and buyer, renders the ZUGFeRD PDF and the XML once and stores both. Corrections only by cancellation (Stornorechnung) or partial correction (Rechnungskorrektur), both drafted first (`draftCredit`): stored as type 381 with positive amounts, issued as e-invoice type 384 with negative quantities and amounts. One that was never sent can be taken back (`invoice_retractions`): it stays stored but no longer counts. Sent by e-mail as rechnung@ through Postfix (archived by always_bcc). |
| Payments and dunning | Payments (also partial) per invoice; open and overdue invoices; Zahlungserinnerung, 1. and 2. Mahnung by e-mail with a new deadline of 10 days. |
| Incoming invoices | Upload of ZUGFeRD PDFs and XRechnung XML (CII or UBL) (read automatically), other PDFs and photos (typed in). The file is kept unchanged; duplicates are refused; an IBAN that differs from the supplier's earlier invoices is flagged. |
| Recurring invoices | On each date the background jobs write a draft for the period (Leistungszeitraum on the invoice); finalizing stays manual. An article can carry a rhythm (e.g. "Wartung jährlich", 12 months) that sets the interval. A recurring invoice marked as **maintenance contract** of a company app (its project = the app's repository) feeds `KOMPANIE_WARTUNG` and the app (see the main README, *Maintenance contracts*). |
| Quotes and orders | Angebote (A-) and Auftragsbestätigungen (AB-) as PDF; quote → order → invoice draft. The terms (AGB, text under Settings → E-Mail) go with them as a PDF of their own (`sales_terms`, stored on issuing; an order from a quote keeps the quote's version). Private customers also get the withdrawal notice (`sales_withdrawal`, statutory model in `src/Invoicing/WithdrawalPdf.php`). |
| Orders without a quote | `/erp/orders`, `/erp/order`: the orders of kind `job` (AU-…) with their state, papers, link, appointments (looked up in Microsoft 365) and a form for a new one (`AgreementForm.vue`, shared with the signatures page). Not to be mixed up with the order confirmations of quotes (AB-…) on `/erp/sales`. Same table and API as the signatures, see below. |
| Signatures on site | `/erp/signatures`, `/erp/sign`: the customer signs on the phone or tablet, an issued quote or order, an order without a quote, an hourly rate agreement (kind `rate`: rate and terms for future work, never a duration), or only the terms for future orders (§ 305 Abs. 3 BGB; once per version of the terms). `prepare()` stores the papers the customer reads, `sign()` stores one PDF with document, declarations, drawn signatures (vector lines), terms and withdrawal notice (`signatures`, migration `0075`; unchangeable once signed). Private customers must have the papers before signing, on paper or with their consent by e-mail, and sign the receipt of the notice separately. Sentences in `shared/lib/signatures.ts`, page in `src/Invoicing/SignaturePdf.php`. German only, like the terms. The mails close with the signature of the document mails (`letterMail()`). **By link** (migration `0076`): `sendLink()` mails the papers with a link valid for 14 days (token stored as SHA-256) to `/bestaetigen`, `confirm()` stores the same PDF without a drawing; not for quotes and orders. Consumers then have the online withdrawal function `/widerruf` (§ 356a BGB, `server/lib/erp/withdrawals.ts`), named in their notice and open without login; the confirmed copy links back to the order, from where it can be withdrawn; the button reads "Zahlungspflichtig bestellen" (§ 312j Abs. 3 BGB). Orders without a quote (kind `job`) have their own number range `AU-2027-0001` (`number_sequences`, migration `0079`), assigned by `prepare()` because the customer reads it before agreeing; a discarded order leaves a gap, and orders from before keep "Auftrag Nr. <id>" (`contractName()`). **From an appointment** (migration `0077`): the card of an appointment with a private customer on "Mein Kalender" sends such an order with the agreed hourly rate, or the price of an article chosen there (proposed first: the default article, `catalog_items.is_default`, migration `0078`), or lets the customer sign it right away on `/erp/sign`, and shows whether it is confirmed (`CalendarEventOrder.vue`, `/api/calendar/event-order`); start and date are printed in the order, and the card warns when the withdrawal period may still run at the appointment and the customer did not ask for an early start, or when the appointment was moved. **Several appointments** (migration `0080`, `signature_appointments`, `server/utils/orderAppointments.ts`): a follow-up appointment can be assigned to an order the customer already has; the order itself names one of them. Deleting an appointment keeps the order as long as others exist (an unconfirmed one then names the next and needs a new link); with the last one an unconfirmed order is discarded, for a confirmed one the user is told that the contract goes on. Before the customer confirms, the appointment is looked up in Microsoft 365: deleted or moved, the order cannot be confirmed. If Microsoft does not answer, it can. |
| Time and services | Hours or flat services per customer, project and order; selected entries become one invoice draft. |
| Bank statements | Kontoauszüge as CAMT files (camt.053, camt.052, also zipped; `server/lib/erp/camt.ts`) or Revolut's CSV (`server/lib/erp/revolutCsv.ts`; Revolut Pro offers no CAMT and no API, the CSV names no IBAN, so the product "Pro" marks the business account and pocket rows are left out). The business account (the IBAN of the settings) keeps the file unchanged and every booking; a booking already known from an earlier file is skipped, transfers between own accounts (e.g. a tax pocket) are set aside at once. Any other account counts as private: the upload is only read, the page shows the debits that fit an incoming invoice, and only the confirmed ones are stored (the file and all other bookings are dropped). Suggestions come from invoice number, amount, known account and name (`server/lib/erp/bankMatch.ts`); assigning marks the invoice as paid on the booking day with the amount debited and from which account. Money coming in on the business account is assigned to the outgoing invoice the customer paid (or a supplier's credit note): it becomes a payment on the booking day, with the Skonto if exactly the offered Skonto is missing; a payment already entered by hand is linked instead of counted twice, and a payment from a booking is removed only by undoing the assignment. Paid from a private account counts as Privateinlage in the report and the export. Only super users. |
| Export and evaluation | ZIP of a period with every document and file as stored plus CSV lists; yearly sums (by invoice date and by payment date, as the EÜR counts) and the § 19 UStG limits. |

**The e-invoice stays in PHP.** `server/lib/erp/engine.ts` runs `php bin/invoice.php render|read`
with JSON on stdin and stdout; horstoeko/zugferd builds and reads the XML, CI validates samples
with Mustang (`.github/workflows/einvoice.yml`). The deploy therefore ships `bin/invoice.php`,
`src/`, `vendor/` and `resources/fonts` next to `node/`; `NUXT_ERP_PHP_BINARY` and
`NUXT_ERP_PHP_DIR` override `php` and the folder above the app.

**Incoming invoices by e-mail.** With a mailbox set up under ERP → Einstellungen (IMAP on
port 993, password encrypted with the app key), the background jobs fetch it every 15 minutes
(`server/lib/erp/mailbox.ts`, also the button "Jetzt abrufen"). Each PDF, XML or photo
attachment, also from messages forwarded as attachment, is kept in `incoming_mail_files`. An
e-invoice is entered at once; any other file waits under Eingangsrechnungen → "Aus dem Postfach"
until it is entered by hand or ignored. The same file is never taken twice (SHA-256). The
message is moved to "Verarbeitet" (or "Ohne Rechnung"), never deleted, and stays in the mail
archive.

**Microsoft 365 (Graph).** Under ERP → Einstellungen → Microsoft 365 the cockpit can fetch the
mailbox and send all its e-mails (documents, alerts, contact form) through Microsoft Graph
instead of IMAP and the server's sendmail; each part is switched on separately
(`server/lib/graph`, migration 0027). It signs in as an Entra app with a certificate (OAuth
client credentials, no password): the cockpit makes the RSA key and a self-signed certificate,
keeps the key encrypted with the app key, and offers the `.cer` to upload once in the app
registration. "Verbindung testen" makes a new certificate active once Microsoft accepts it.
30 days before it runs out, the background job adds the next certificate with Graph `addKey`
(proven with the current one, no extra permission needed) and removes the old one with
`removeKey` at the next run. The app gets no Mail.* permission in Entra; access is limited in
Exchange Online with RBAC for Applications: "Application Mail.ReadWrite" for the incoming
invoices mailbox (messages are moved) and "Application Mail.Send" for the sender mailboxes.
`NUXT_MAIL_GRAPH_LOGIN` and `NUXT_MAIL_GRAPH_API` change Microsoft's addresses for tests only.

**Calendar sync.** On "Mein Kalender" (`/calendar`, every user) each user adds their other
calendars by secret iCal address (Google: "Geheime Adresse im iCal-Format"; Outlook: a calendar
published with "Kann anzeigen, wann ich beschäftigt bin"). The cockpit keeps one private "busy"
event ("Blocker: <name>"; its text holds the title and description of the appointment, which only
the owner sees because the event is private) per appointment in the Microsoft 365 calendar of the
user's own e-mail address from the user administration, for the next 180 days
(`server/lib/calendar`, migrations 0037 to 0039; a changed title, description or calendar name
updates the blocker through `content_hash`). Users cannot choose another mailbox, so nobody writes into someone
else's calendar. Microsoft Bookings counts busy times in its staff's calendars, so those times
are no longer offered. Repeating appointments are expanded with ical.js; cancelled appointments
and ones shown as free do not block. The cockpit remembers each event it made
(`calendar_blockers`), moves or removes it when the appointment changes, makes it again when it
was deleted by hand, and never touches other events. When a calendar cannot be read, its
blockers stay; a disabled user, a user who switches off or deletes a calendar loses the blockers
at the next run. The addresses are stored encrypted and never shown again. It runs with the
background jobs and from "Jetzt abgleichen", at most 200 changes per run. Access is limited like
the mail: "Application Calendars.ReadWrite" in RBAC for Applications with the scope "Cockpit
Kalender" (mailboxes with `CustomAttribute3 = CockpitCalendar`); for a new user run
`Set-Mailbox <address> -CustomAttribute3 CockpitCalendar` once. The tab "Kalender" shows the
user's week; a click on an appointment opens its card (`GET /api/calendar/event?id=`, the
appointment's text, people and Teams link, with "In Outlook öffnen"). Own appointments can be
added ("Neuer Termin", `POST /api/calendar/events`), changed and deleted (`PUT`/`DELETE
/api/calendar/event?id=`, `server/lib/calendar/edit.ts`); blockers of the sync and other
people's invitations are refused. A new appointment can invite attendees (Microsoft sends the
invitations), be a Teams meeting (the cockpit says so when Microsoft returns no Teams link) and
repeat daily, weekly on chosen days, monthly or yearly; from the card an appointment of a series
can be deleted alone or with its whole series (`?series=1`). A blocker can be removed by hand ("Blocker entfernen",
alone or for its whole series; `DELETE /api/calendar/blocker?id=`), e.g. for a meeting at work
the user does not attend: `calendar_hidden` (migration 0040) remembers it and the sync makes no
blocker for it again; "Wieder anzeigen" on the Abgleich tab forgets them. Each user can also make a secret
calendar address of their own calendar without the blockers (`/api/calendar-feed/<token>.ics`,
public route outside the session middleware; 256-bit token, stored hashed and encrypted, migration
0041), e.g. to subscribe to it in a private Google calendar without duplicates. Times go to Graph with the Windows zone name (W. Europe
Standard Time), and an unchanged text is not sent, so its formatting stays.
Users with the sales role can link an appointment to a customer (in the form, or directly on the
card, invitations of others included; `PUT /api/calendar/event-customer?id=`). The link stays in
the cockpit (`calendar_event_customers`, migration 0046, `server/lib/calendar/customers.ts`),
keyed by the Graph id; for an appointment of a series it is kept on the series. The week and the
card show the customer's current name; users without the sales role see no customers.
The customer page lists the user's upcoming appointments of that customer (`GET
/api/calendar/customer-events?customerId=`, next 365 days, series expanded through Graph's
instances; links of appointments deleted in Outlook are removed) and opens the same card and form
as the calendar (`components/CalendarEventDialogs.vue`), so they can be changed there too.
Each appointment can have a kind ("Art": Teams, Telefon, Vor Ort, Sonstiges), stored as an Outlook
category of that name (`APPOINTMENT_KINDS` in `shared/lib/calendar.ts`; for a series on the series,
like "Nicht im Kalender-Link"; from the card also for invitations, `PUT /api/calendar/event-kind`).
The location field then holds the phone number or address, and the card links it to the phone app
(`tel:`) or maps (Google Maps address); "Teams" makes the appointment a Teams meeting.

**Invoices without e-invoice data.** When such a file is entered, the form is filled with
suggestions (`POST /api/erp/incoming/extract`). The text comes from the PDF itself (pdftotext)
or, for scans and photos, from Tesseract OCR with the German model (`server/lib/erp/ocr.ts`);
both run on the server, so the invoice never leaves it. Plain rules find number, dates,
amounts, IBAN and a known supplier (`server/lib/erp/extract.ts`); a field stays empty when the
rules are not sure, and amounts are only filled when net + tax = gross. The programs are
installed by `cockpit-setup ocr`; without them the form stays empty and says so.

**What was bought.** `incoming_invoices.description` ("Was wurde gekauft?") is shown next to the supplier
in the lists, the VAT return, the EÜR and the export. `server/lib/erp/describe.ts` suggests it from the
lines of an e-invoice (filled in at once) or from the item table in a PDF's text (a suggestion in the
form): the dearest three items, without postage, discounts and items that cost nothing. For older
invoices the page Eingangsrechnungen reads the stored documents again and offers the suggestions in
one list (`/api/erp/incoming/descriptions`); a description someone entered is never overwritten there.

**VAT return over ELSTER.** The page Umsatzsteuer computes the return (`shared/lib/vat.ts`).
`server/lib/erp/ustva.ts` writes it as ELSTER XML (data type UStVA 2026, checked against the
official schema and with ERiC). ERiC, the tax administration's C library, checks, encrypts and
sends it; `server/lib/erp/eric.ts` starts `python3 -I bin/eric-helper.py` per request (ctypes,
JSON over stdin/stdout, so the certificate PIN never appears in a process list or file, and a
crash of the library cannot stop the cockpit). ERiC's licence forbids publishing it: it is
never committed (see `.gitignore`), but copied to the server and installed with
`cockpit-setup eric <ERiC archive>` to `/opt/eric/current`. Its run logs go to
`/var/lib/cockpit/eric-log` and are deleted after 90 days. Every transmission needs the
5-digit Hersteller-ID that the tax administration assigned to this software; tests use the
test marker 700000004 and a Bavarian test tax number.
On the page, the card "Versand über ELSTER" (`components/VatElsterSettings.vue`) first shows the
privacy texts that ERiC's licence (§ 5) requires and stores the confirmation, then takes the tax
office, the Hersteller-ID and the certificate (.pfx, encrypted with the app key; the PIN is typed
in for every transmission). Each month card can check and send (`components/VatElsterMonth.vue`,
`server/lib/erp/elster.ts`); every transmission that reached ELSTER is kept in
`vat_transmissions` with its XML and protocol PDF, and a real one records the month as filed.

**Annual profit statement (EÜR).** `/erp/annual` ("Jahresabschluss", super only) sorts a year into the
lines of the official form "Anlage EÜR": payments received, paid incoming invoices, VAT payments,
depreciation from the asset register, withdrawals and deposits. The computing is in
`shared/lib/euer.ts` (pure, unit tested), the queries in `server/lib/erp/euer.ts`. It works for a small
business (§ 19 UStG) only, so expenses count gross. An invoice goes to the line of its category
unless `incoming_invoices.euer_line` names another one; December's VAT paid by 10 January still
counts for the old year (§ 11 Abs. 2 EStG). `euer_entries` holds amounts added by hand (money
between the accounts, home office). Paid invoices without "Bezahlt von" can be completed in bulk;
an account chosen before is never overwritten. Line numbers are those of the 2026 form.

**Trips.** The page "Fahrten" (`shared/lib/trips.ts`, table `trips`, migration `0067`) records business
trips with the private car: 0,30 € per kilometre driven, there and back. The sum goes into the EÜR as an
expense and, the same amount, as a deposit; the export has the list as `fahrten.csv`.

**Yearly returns over ELSTER.** The same page sends the VAT return (Umsatzsteuererklärung, data type
USt_2026; owed because of § 13b, § 18 Abs. 4a UStG) and the Anlage EÜR with its asset list (EUER_2026).
`server/lib/erp/annual.ts` collects the numbers and says what is missing, `annualXml.ts` writes the XML,
`shared/lib/annual.ts` holds the pure sums. The tax of the year is the sum of the months, so a year whose
months are all filed ends at 0,00 €. Transmissions are kept in `annual_transmissions` and never changed.
ERiC refuses an EÜR before the year is over, even a check. Each form needs its own ERiC plugin
(`libcheckUSt_2026.so`, `libcheckEUER_2026.so`): install the full ERiC archive with `cockpit-setup eric`.
A new year needs its schema checked first; then add it to `ANNUAL_YEARS`. The income tax return is
made outside the ERP.

**Senders and logo.** Each kind of document (invoice, cancellation, reminder, quote, order
confirmation) can have its own From address in the settings; empty falls back to the general
sender (`senderFor()` in `shared/lib/erp.ts`). The logo may be PNG, JPEG or SVG. An SVG is
checked strictly (no scripts, no links outside the file, no DOCTYPE) and turned into a 600 dpi
PNG with resvg at upload (`server/lib/erp/logo.ts`); only that PNG is stored, printed and shown,
so the SVG itself never reaches a browser. Text in an SVG uses the fonts installed on the server.

**What is issued cannot change** (§ 146 Abs. 4 AO, GoBD): triggers refuse any update or delete
of finalized invoices, their lines and files, received files and issued quotes. Each
finalized invoice carries `hash = SHA-256(prev_hash | number | sha256(xml) | sha256(pdf))` in the
order of `chain_no`; `GET /api/erp/invoices/verify` and every export recompute the chain.

## MCP server

Claude (claude.ai, desktop and phone apps, Claude Code) reads the ERP, and if allowed creates drafts, through an MCP server at
`https://intern.steuten-it-solutions.de/mcp`, with the rights of the user who connected it. Add it in
Claude under Settings → Connectors → custom connector with that address; Claude then opens the cockpit's
login (password and TOTP) and a consent page. Connections are listed and ended under "Mehr" →
"Verbundene Apps" (`/connections`).

- Protocol: JSON-RPC over HTTP POST (Streamable HTTP without streams, stateless, no session id), versions
  2025-11-25, 2025-06-18 and 2025-03-26. Methods: `initialize`, `ping`, `tools/list`, `tools/call`.
  Logic in `server/lib/mcp/protocol.ts`, route `server/routes/mcp.ts`.
- Tools: `server/lib/mcp/tools.ts` (shared checks, `whoami`), `sales.ts` (overview, search, projects, invoices,
  quotes/orders, recurring invoices, customers, articles, time), `purchasing.ts` (incoming invoices, `describe_incoming_invoices`, `record_incoming_invoice`, `update_incoming_invoice` and
  `set_incoming_payment` with drafts, suppliers,
  costs; year report and company data for super), `documents.ts` (`get_document`: invoice PDF/XML, quote/order PDF, its terms and withdrawal notice, signed PDF,
  incoming invoice file, as text plus image or embedded PDF), `assets.ts` (`list_assets`, `create_asset`: fixed
  assets, super), `vat.ts` (`get_vat_return`: the VAT return months with their payments, super; unlike the page it fetches no
  ECB rates; `record_vat_payment`: notes a transfer to the tax office, with drafts), `appOrders.ts`
  (`list_app_orders`, `create_app_order`: orders of the club app; accepting stays in the browser), `signatures.ts` (`list_signatures`, `prepare_signature`; signing and sending stay in the browser), `trips.ts` (`list_trips`, `create_trip`), `updateKeys.ts` (`list_update_keys`: update keys of the company apps without the keys
  themselves, super),
  `bank.ts` (`list_bank_transactions`: bookings of the statements with
  suggestions; assigning stays in the browser), `euer.ts` (`get_annual_returns`: state of the yearly returns; `get_euer`: the profit
  statement of a year by the lines of the official form; `set_paid_from`, `add_euer_entry`: fill in what is missing, with drafts; super) and `registry.ts` (the list). Every new ERP page gets its tools here too (read, and drafts where it fits). Amounts keep their cents
  and get a euro text next to them (`shape.ts`, `withEuro`); lists are paged (50, at most 200).
  Each tool names its area (`shared/lib/access.ts`); `tools/list` shows only the tools the user's roles
  open, and `tools/call` checks again.
- Drafts: `drafts.ts` (`create_invoice_draft`, `create_credit_draft`, `create_sales_draft`, `add_time_entry`, `create_customer`, role
  Verkauf) only create things that stay editable in the browser; finalizing, sending, cancelling and payments
  have no tool. They appear only on connections whose user ticked "Auch Entwürfe anlegen, Eingangsrechnungen erfassen und berichtigen" on the consent page
  (scope `erp:draft`; off by default, existing connections stay read-only until reconnected). Their input goes
  through the same checks as the ERP's forms (`server/lib/erp/input.ts`). Correcting an entered
  incoming invoice (details, payment note) has tools too, marked as changing (`changes: true`), so Claude asks
  first. The IBAN, changing the supplier and discarding stay in the browser.
- Files from Claude (`inbox.ts`): a model cannot write out a normal PDF as base64, so `create_upload_link` returns a
  one-time token (15 minutes, one file, stored as `oauth_tokens.kind = 'upload'`) and Claude sends the file with
  curl to `POST /mcp/upload` (`server/routes/mcp/upload.post.ts`, multipart field `file`, token in the
  `Authorization` header so that it stays out of the access log). The file goes through the Ablage
  (`server/lib/erp/drop.ts`); `record_incoming_invoice` then enters the waiting file. `drop_file` (base64) remains for
  small files. Claude's own network must be allowed to reach the cockpit's host.
- OAuth: the cockpit is its own authorization server (`server/lib/mcp/oauth.ts`, rows in
  `server/lib/mcp/store.ts`, migration `0036_mcp_oauth.sql`). Endpoints: `/.well-known/oauth-protected-resource[/mcp]`
  (RFC 9728) and `/.well-known/oauth-authorization-server` (RFC 8414), both in `server/mcp` and registered in
  `nuxt.config.ts`; `POST /oauth/register` (RFC 7591), the consent page `/oauth/authorize`
  (`app/pages/oauth/authorize.vue`, API `server/api/oauth`), `POST /oauth/token`.
- Rules: authorization code with PKCE S256 only; only Claude's redirect addresses
  (`https://claude.ai/api/mcp/auth_callback` and `http://localhost:<port>/callback`); codes 10 minutes and once;
  access tokens 1 hour; refresh tokens 30 days and replaced on every use (a reused one revokes the connection);
  only SHA-256 hashes are stored. A disabled user's tokens stop working at once.
- `/mcp`, `/mcp/upload`, `/oauth/token`, `/oauth/register` and `/.well-known/…` have no session and no CSRF check
  (`server/middleware/session.ts`): an OAuth token or the client's credentials are the proof.
- Every tool call is logged in `mcp_calls` (user, tool, success; not the data) and limited to 120 per user and
  minute. Old rows, expired tokens and unused clients are removed when a client registers.
- Claude's servers call from `160.79.104.0/21`; the server must stay reachable from there.

## Dependency overrides

`package.json` has an `overrides` entry that lifts `tar` to version 8 for `@mapbox/node-pre-gyp`.
That package comes in through Nuxt's build (file tracing via `@vercel/nft`) and still asks for
`tar` 7, which has known high-severity advisories; the weekly audit (`.github/workflows/audit.yml`)
fails on them. node-pre-gyp only uses `tar` for its own install and package commands, which the
build never runs. Remove the override once node-pre-gyp itself depends on `tar` 8 or later.

The minimum versions in `overrides` must stay above the known advisories. Dependabot cannot
raise an override itself: its security update then fails with `security_update_not_possible`. In that
case raise the version in `overrides`, run `npm install` and commit `package-lock.json` with it.

## Deployment

A merge to `main` runs `.github/workflows/deploy.yml`: CI of both cockpits, then the PHP files as
before and this app's build (`.output`, Node server with all dependencies) to
`/srv/cockpit/app/node` on the VPS (`bin/deploy-sftp.sh`). The new build is uploaded next to the
running one and swapped in with two renames, so a running server never sees half of each. Then
the file `.node-deployed` is rewritten, and systemd restarts the Node services
(`cockpit-app-deploy.path`). The previous build stays in `node-old/`.

On the server (all steps as root, `cockpit-setup <step>` loads the current `bin/server-setup.sh`
from `main`):

| Step | What it does |
| --- | --- |
| `cockpit-setup node` | Installs Node.js 24 (official build, checksum pinned), writes `/etc/cockpit/app.env` from `config/config.php` (`bin/config-to-env.php`) and the systemd units. Starts nothing before the cutover. Run it again after every change of `config.php`; a running cockpit then restarts with the new values. |
| `cockpit-setup rehearsal` | Copies the database to `cockpit_rehearsal` and starts the Node cockpit on it at `127.0.0.1:3001`, without background jobs, e-mails, push, issues or receiver. Open it through an SSH tunnel (the step prints the command). |
| `cockpit-setup rehearsal-stop` | Stops the rehearsal and drops the copy. |
| `cockpit-setup cutover` | Switches both host names to the Node cockpit (details below). |
| `cockpit-setup rollback` | Back to the PHP cockpit: its Apache sites and cron job again, Node stopped. |
| `cockpit-setup intern` | Moves the cockpit to `intern.steuten-it-solutions.de`; `cockpit.` redirects there (details below). |
| `cockpit-setup alerts [address]` | Alerts of the company apps by e-mail (default `info@`, sent from `noreply@`) and web push: creates the VAPID key `config/vapid.pem` once and adds the sections `alerts` and `push` to `config.php` if they are missing, then restarts the cockpit. Then switch push on per device on the page *Warnungen*. |
| `cockpit-setup releases [owner/repo]` | Releases of the company app on the page *Projekte*: adds the section `releases` to `config.php` (default repository `Steuten-IT-Solutions/Kompanie-App-Template`) with a new webhook secret if it is missing, restarts the cockpit and prints the secret for the GitHub App's webhook (optional; without it the cron reads the releases every 15 minutes). |

`config/config.php` stays the only place for settings, also after the cutover: the PHP cockpit
remains deployed as the way back, and both read the same values, database and key files.

### What the cutover does

1. Writes `app.env` from `config.php`, starts `cockpit-app` (Node on `127.0.0.1:3000`) and checks
   that the login page answers. If not, nothing is switched.
2. Notes the enabled Apache sites of `cockpit.` and `status.` (the PHP ones, written by `base` and
   certbot) in `/etc/cockpit/php-sites`, disables them and enables `cockpit-node`:
   - `cockpit.steuten-it-solutions.de` → Node; `/_receiver` is blocked there.
   - `status.steuten-it-solutions.de` → Node under `/_receiver/` (the receiver answers only this
     host name); at most 3.2 MB per request.
   - Port 80 redirects to HTTPS, except Let's Encrypt's challenges. TLS uses the existing
     certificate.
   An invalid configuration switches back at once.
3. Checks through Apache that the cockpit page comes from Nuxt, the status receiver answers and
   `/_receiver` is blocked on the cockpit host. If not, it switches back to PHP.
4. Turns the PHP cron job off (`/etc/cron.d/cockpit`, saved for the rollback) and enables
   `cockpit-app` at boot. The jobs now run inside Node every 15 minutes, with the same database
   lock as before.
5. Tests the certificate renewal (`certbot renew --dry-run`); a failure is only a warning.

### Cutover checklist

Before:

1. Merge the pull request; wait until the deploy workflow is green.
2. `cockpit-setup node`, then `cockpit-setup rehearsal`.
3. On the PC: `ssh -N -L 3001:127.0.0.1:3001 root@<server>` and open `http://localhost:3001`.
   Log in (same password and code), look at the overview, a project, costs, alerts and an
   installation, press "Aktualisieren", save a note. Everything touches only the copy.
4. `cockpit-setup rehearsal-stop`.

Cutover (about 5 minutes, best when no release is running):

5. `cockpit-setup cutover`.
6. Log in at `https://cockpit.steuten-it-solutions.de` (the old session ends; log in again).
7. Within an hour: the overview shows new heartbeats of the company apps, and the cron status a
   run by `node`. `journalctl -u cockpit-app -f` shows the server's log.
8. On the phone: open the cockpit once and check that push still works (page "Warnungen").

If something is wrong: `cockpit-setup rollback`, and the PHP cockpit is back as before.

### Move to intern.steuten-it-solutions.de

Since November 2026 the cockpit lives at `https://intern.steuten-it-solutions.de`. The DNS name
needs no change: Strato's wildcard record already points every subdomain to the server.
`cockpit-setup intern`:

1. Stops if `intern.` does not resolve to this server.
2. Lets the port 80 host answer for `intern.` and gets its own Let's Encrypt certificate.
3. Sets `base_url` in `config.php` to `https://intern.steuten-it-solutions.de` (a copy of the old
   file stays in `/etc/cockpit/config.php.before-intern`), rewrites `app.env`, restarts Node.
   Links in alert mails use the new address from now on.
4. Serves the cockpit on `intern.`; `cockpit.` answers every request with a permanent redirect to
   the same path on `intern.`. `status.` is unchanged, so the company apps need nothing.
5. Checks the login page, the redirect and the receiver.

Running it again is safe. Afterwards on every device: log in again (the session cookie belongs to
the host name), switch push on again under "Warnungen" and add the app to the home screen again.
The Microsoft 365 connection is not affected (it signs in without a redirect address).
