# Project Cockpit

Private management cockpit for all Steuten IT Solutions projects, served at
`https://intern.steuten-it-solutions.de` (until November 2026 `cockpit.`, which now redirects there). It is moving from the IONOS webspace to an own VPS
(Strato, Debian 13); see "Own server" below. Until the move is finished, both setups are documented.

The user interface is German; code, comments, commits and documentation are English.

- **Phase 1:** login with password and TOTP second factor, recovery codes, throttling,
  security log, cron heartbeat and SFTP deployment.
- **Phase 2:** project cards from a read-only GitHub App (CI status of the default branch,
  latest release, open issues and pull requests, last push), a page per project with links
  and a note that keeps every saved version, hiding projects, a refresh button.
- **Phase 3 (in progress):** latest Vercel production deployment on each card; running and last early and
  stable releases of the company app (webhook, live on the dashboard); status
  reports of the company apps (Kompanie-Apps) with history, traffic lights and alerts by
  e-mail and push; bug reports of the company apps;
  costs (from the incoming invoices, plus Vercel's charges of the current month).

## Stack

- PHP 8.4 (the webspace runs 8.4; the code requires ≥ 8.3), no framework
- MariaDB via PDO
- Composer packages: `paragonie/constant_time_encoding` (Base32), `chillerlan/php-qrcode` (QR code for TOTP enrolment)
- CI: lint, PHPStan level 8, PHPUnit — see `.github/workflows/ci.yml`

## Layout

```
public/       document root of the cockpit subdomain (index.php, assets, .htaccess)
receiver/     document root of the status subdomain (accepts status and bug reports only)
website/      the static company website on www (see "Company website")
src/          application code (namespace Cockpit\)
templates/    PHP templates; every dynamic value is escaped with $e()
migrations/   NNNN_name.sql, applied in order by cron/run.php and the setup page
cron/run.php  cron entry point (CLI only)
config/       config.example.php in Git; config.php only on the server
var/          sessions (server only, never deployed)
```

Only `public/`, `receiver/` and the static `website/` may be reachable from the web. A root `.htaccess` denies everything
in case the document root is ever pointed at the project root by mistake.

## Server setup on the IONOS webspace (one-time, legacy)

1. **Subdomain:** `cockpit.steuten-it-solutions.de` → folder `cockpit/public`, SSL on.
   Keep `cockpit/` outside any other domain's document root (e.g. at the webspace root next to
   the main site's folder), so the code is never inside a web-served directory.
2. **Database:** create a MariaDB database in the IONOS panel.
3. **Deployment secrets** in GitHub (Settings → Secrets and variables → Actions):
   `SFTP_HOST`, `SFTP_USER`, `SFTP_PASSWORD`, `SFTP_KNOWN_HOSTS`, `SFTP_TARGET_DIR`.
   See the header of `.github/workflows/deploy.yml`. Verify the host key fingerprint
   before storing `SFTP_KNOWN_HOSTS`.
   `SFTP_TARGET_DIR` is the `cockpit` folder as the SFTP user sees it. `bin/deploy-sftp.sh`
   refuses to deploy into a folder that holds anything but an earlier deployment, because the
   upload deletes whatever is not part of the build.
4. **Deploy:** merge to `main` (or run the *Deploy* workflow manually).
5. **Configuration:** on the server, copy `cockpit/config/config.example.php` to
   `cockpit/config/config.php`, fill in the values and `chmod 600` it. `app_key` (≥ 40
   characters) and `setup_token` (≥ 32 characters, letters and digits only, because it is
   part of the setup URL) can be random passwords from a password manager. Never commit or paste these values anywhere.
6. **Cron:** in the IONOS cron manager create a *UnixCron* job. Its command field takes one
   absolute path without spaces, so enter the path of `cron/run.sh` exactly as the dashboard
   shows it under *Cron-Befehl*; the wrapper runs `cron/run.php` with the newest PHP 8.3/8.4
   CLI (`/usr/bin/php` is PHP 4.4 on IONOS). Schedule: minutes `*/15`, all other fields `*`.
   The dashboard shows the last run and the PHP version it used.
7. **First user:** open `https://cockpit.steuten-it-solutions.de/setup?token=<setup_token>`,
   create the account, enrol the authenticator app and store the recovery codes.
   Then remove `setup_token` from `config.php`. The page answers 404 as soon as a user exists.

## Own server (Debian 13 VPS)

`bin/server-setup.sh` sets up a fresh Debian 13 server as root: Apache with the build's
`.htaccess` files (`AllowOverride All`), PHP 8.4 FPM in a pool running as user `cockpit`,
MariaDB, firewall (22, 80, 443), key-only SSH (only if a key is installed), automatic security
updates, fail2ban, a cron job every 15 minutes in `/etc/cron.d/cockpit` and a nightly database
dump to `/var/backups/cockpit/` (one file per weekday), so a file backup of the server holds a
consistent copy of the database. It is safe to run again. Its last part, also available alone as
`cockpit-setup harden` for servers set up earlier, hides Apache's version, turns off folder
listings, adds fail2ban jails for the mail archive's password prompt and for repeat offenders,
and lets needrestart restart services after library updates. The Node cockpit's systemd unit
mounts the application folder read-only (step `node`), so a hole in the app cannot change its code.

Every run also installs `/usr/local/sbin/cockpit-setup`: `cockpit-setup <step> …` loads the
current `bin/server-setup.sh` from `main` on GitHub and runs it, so it never has to be copied by
hand (e.g. `ssh -t root@<server> "cockpit-setup archive"`). For a first run without it:
`curl -fsSL https://raw.githubusercontent.com/Steuten-IT-Solutions/project-cockpit/main/bin/server-setup.sh -o /root/server-setup.sh && bash /root/server-setup.sh <step>`.

The steps `node`, `rehearsal`, `rehearsal-stop`, `cutover` and `rollback` prepare and switch to
the new Nuxt cockpit; see `app/README.md`, "Deployment" and "Cutover checklist".

1. **Server:** order the VPS with the Debian 13 image, log in as root with an SSH key, copy
   `bin/server-setup.sh` to the server and run `bash server-setup.sh base`.
2. **Deploy key:** create one locally (`ssh-keygen -t ed25519 -f cockpit-deploy -N ''`), put
   `cockpit-deploy.pub` into `/srv/cockpit/.ssh/authorized_keys` on the server.
3. **GitHub secrets:** `SFTP_HOST` (server name or IP), `SFTP_USER` = `cockpit`,
   `SFTP_PRIVATE_KEY` (content of `cockpit-deploy`), `SFTP_KNOWN_HOSTS` (`ssh-keyscan <host>`;
   compare the fingerprint with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the
   server), `SFTP_TARGET_DIR` = `/srv/cockpit/app`. Remove `SFTP_PASSWORD`. Then run *Deploy*.
4. **Data from the webspace:** download `config/config.php`, `config/*.pem` and `var/` over
   SFTP, export the database in phpMyAdmin. On the server put the files into
   `/srv/cockpit/app/config/`, set the `database` values from `/root/cockpit-database.txt`,
   `chown cockpit: /srv/cockpit/app/config/* && chmod 600 /srv/cockpit/app/config/*`, and import
   the dump with `mariadb cockpit < dump.sql`. Keep `app_key` and `vapid.pem` unchanged: a new
   `app_key` invalidates every TOTP enrolment and recovery code, a new VAPID key every push
   subscription.
5. **Switch:** switch off the IONOS cron job, import a fresh dump, point the A/AAAA records of
   `cockpit.` and `status.` to the server, then run `bash server-setup.sh certs`. The MX records
   stay unchanged until the mail server is verified.
6. **Mail:** alert e-mails use PHP `mail()`, which needs a local `sendmail`; see *Mail server*.
7. **Fast deployments:** with `SFTP_PRIVATE_KEY`, *Deploy* sends the build as one archive over
   SSH to `bin/receive-deploy.sh` of the previous deployment. It unpacks it next to the
   application, swaps each folder in with a rename, keeps the replaced version in
   `/srv/cockpit/app/.previous/` and logs each deployment in `.deploy-log`. The first deployment
   with this script uploads file by file over SFTP once and brings the script along. Nothing to
   install.

## Company website

`website/` is the company website for `www.steuten-it-solutions.de` (the apex redirects to www):
plain HTML, one stylesheet and three small scripts, no cookies, nothing loaded
from other hosts, plus a contact form (see below). `assets/phones.js` lets visitors drag the phones
in the hero (without it they are plain links). `assets/carousel.js` adds arrows and dots to the row of
projects, which can be swiped without it too. `assets/app-preview.js` runs "Ihre Vereins-App in 30 Sekunden"
on its own page `/app-vorschau/` (a sample app in the visitor's name, two colours and logo, which never leaves the browser; help and dark mode work as in the real app, full-screen view for sales talks, link that carries the
settings behind the `#`, prefilled contact form); without scripts that page only shows a note and the form. The club app page links there.
`/vereins-app/` (`/en/club-app/`), linked from the home page, describes the club app with features and prices, mainly for visitors
from search engines; the prices are the ones of the ERP articles, so change both together. Pages are
folders with an `index.html` (`/impressum/`, `/datenschutz/`); `404.html` is the error page.
The site is German and English: the English pages mirror the German ones under `/en/`
(`/en/club-app/`, `/en/app-preview/`, `/en/imprint/`, `/en/privacy/`, `/en/contact/thanks/`, `/en/contact/error/`). Each pair links to the
other with a language switch in the header and `<link rel="alternate" hreflang>` in the head; the
English legal pages say that the German texts are binding. Change both languages in the same pull
request. The English form sends `lang=en`, so the contact route redirects to the English result pages.
The design (dark, anthracite like the logo) is defined by the variables at the top of
`website/assets/site.css`; the decorative motion is CSS only and off for visitors who prefer reduced
motion. The CSP (`cockpit-setup website`) allows scripts from this host only (`script-src 'self'`).

- **Check:** `bin/check-website.sh` (CI job `website`) fails on open placeholders
  (`{{OFFEN: …}}`), inline scripts or styles, resources loaded from other hosts (links to
  other sites are fine) and broken internal links, so an unfinished page cannot be deployed.
- **Caching:** browsers keep files in `assets/` for an hour, so pages link style sheets and scripts with
  the hash of their content (`site.css?v=…`). After changing one, run `bin/check-website.sh --fix`; the
  check fails if a page still links the old version.
- **Deployment:** part of every build (`/srv/cockpit/app/website`).
- **Search engines:** `website/sitemap.xml` lists every indexable page with its German and English
  version (hreflang) and is named in `robots.txt`. Add new pages there too; the contact result
  pages are `noindex` and stay out.
- **App screenshots:** `website/assets/projects/*.webp` (German) and `website/assets/projects/en/*.webp`
  (English, used by `website/en/`) are refreshed every Monday by
  `.github/workflows/website-screenshots.yml` (`bin/website-screenshots.py`, phone view; the apps
  choose their language from the browser locale, `de-DE` or `en-US`).
  A picture is only replaced when it looks noticeably different; then the workflow commits to a
  branch, opens a pull request, merges it and starts `deploy.yml` (fully automatic, as Christian
  decided; see "Protected main branch" for the setting it needs). If an app does
  not answer or shows an unexpected page, the run fails and nothing changes. Run it by hand under
  Actions → "Website screenshots" → "Run workflow". To add an app, add it to `APPS` in the script.
- **Server:** `cockpit-setup website` writes the Apache site `cockpit-website` (no PHP, strict
  CSP, HSTS) and logs to `/var/log/website/`, deleted after at most 7 days, as the privacy
  notice states. Until both `www.` and the apex point to the server (A and, if present, AAAA)
  it serves HTTP only; after the DNS change run it again and it gets a Let's Encrypt
  certificate and switches to HTTPS.
- **Further domains:** `.com`, `.info`, `.online` and `.org` (`WEB_REDIRECTS`) redirect, with
  their `www.`, permanently to `https://www.steuten-it-solutions.de/` (Apache site
  `cockpit-redirects`). Each gets its own certificate as soon as both names point to the server;
  until then it redirects over HTTP only. Run `cockpit-setup website` again after DNS changes.
- **Order form:** `/vereins-app/bestellen/` (club app). Apache forwards `POST /vereins-app/bestellen/senden`
  to `app/server/routes/_website/bestellung.post.ts` with up to 6 MB, because it may carry a logo.
  The order is stored in `app_orders`; company and club get a mail. Accepting it on the ERP page
  "Bestellungen" creates customer, invoice draft and maintenance contract (one that does not
  renew if the club wants no maintenance after the first year). Rejecting it always mails the club,
  with an optional reason; if the mail fails, the order stays open. The prices in the pages must match
  `APP_PRICES` in `app/shared/lib/appOrders.ts` (unit test); a change to the terms needs a new
  `APP_TERMS_VERSION`. After changing the Apache part, run `cockpit-setup website` on the server.
- **Contact form:** with the order form the only dynamic part. Apache forwards `POST /kontakt/senden`
  to the Node cockpit, `app/server/routes/_website/kontakt.post.ts`, which answers only for the
  www host name, mails the message from `noreply@` to `info@` through sendmail (Reply-To: the
  visitor) and redirects to `/kontakt/danke/` or `/kontakt/fehler/`. Spam protection without
  third parties: a honeypot field, a limit on links, 5 messages per IP and 30 in total per hour
  (in memory only). Rspamd would score the visitor's Reply-To as spoofed, so for mail from
  127.0.0.1 with sender `noreply@` the steps `mail` and `website` switch off `SPOOF_REPLYTO` and
  `FREEMAIL_REPLYTO_NEQ_FROM` (`/etc/rspamd/local.d/settings.conf`). Settings `NUXT_WEBSITE_HOST`, `NUXT_WEBSITE_CONTACT_TO`,
  `NUXT_WEBSITE_CONTACT_FROM` (defaults in `app/nuxt.config.ts`).
- **Legal texts:** the Impressum (§ 5 DDG) and the privacy notice describe the real setup. When
  the site gets a contact form, analytics, external fonts or embedded media, update
  `website/datenschutz/index.html` in the same pull request.

## Mail server

`bash server-setup.sh mail` turns the VPS into the mail server of `steuten-it-solutions.de`:
Postfix replaces exim4, receives on port 25 and accepts mail from clients on 587 (STARTTLS) and
465 (TLS) with login only; Dovecot keeps the mailboxes under `/var/vmail` and serves IMAP on 993
only; Rspamd rejects obvious spam, moves likely spam to *Junk* and DKIM-signs every outgoing
mail, including the cockpit's `mail()`. The certificate for `mail.steuten-it-solutions.de` comes
from Let's Encrypt; a renewal hook reloads Postfix and Dovecot. Only root and `cockpit` may use
the local `sendmail`; mail for root goes to the admin mailbox.

The addresses are the `MAILBOXES` and `FORWARDS` lists at the top of the script; run `mail`
again after changing them. Each mailbox may send as itself, each forwarding's target as the
forwarding too (`rechnung@` sends as `invoice@`):

| Address | Kind |
|---|---|
| `christian.steuten@` | mailbox |
| `info@` | mailbox |
| `rechnung@` | mailbox; the cockpit sends invoices from here |
| `eingangsrechnung@` | mailbox for supplier invoices; the cockpit will read it over IMAP |
| `dmarc@` | mailbox for DMARC reports |
| `invoice@` | → `rechnung@` |
| `belege@` | → `eingangsrechnung@` |
| `noreply@` | → `christian.steuten@` (sender of cockpit alerts; bounces arrive there) |
| `postmaster@`, `abuse@` | → `christian.steuten@` |

The further domains in `MAIL_ALIAS_DOMAINS` (`.com`, `.info`, `.online`, `.org`) receive mail for
the same addresses: `info@steuten-it-solutions.com` lands in `info@steuten-it-solutions.de`.
There is no catch-all, and nobody sends as these domains. Their DNS records: `MX @ 10
mail.steuten-it-solutions.de`, `TXT @ v=spf1 -all`, `TXT _dmarc v=DMARC1; p=reject;`.

1. **Preconditions:** outbound port 25 open, A/AAAA of `mail.` point to the server, reverse DNS of
   the IPv4 (and IPv6) address is `mail.steuten-it-solutions.de`.
2. **Install:** `bash server-setup.sh mail`. It prints the DNS records of step 4.
3. **Passwords:** `bash server-setup.sh mail-password <address>` for every mailbox. It asks
   twice; the password is stored as an Argon2id hash in `/etc/dovecot/passwd` and never
   appears on the command line.
4. **DNS** (keep the MX records unchanged for now):
   - `TXT s2026._domainkey` = the DKIM value printed by the script,
   - `TXT _dmarc` = `v=DMARC1; p=none; rua=mailto:dmarc@steuten-it-solutions.de`,
   - SPF (`TXT @`): add `ip4:<IPv4> ip6:<IPv6>` of the server to the existing record, keep the
     IONOS part until the move is finished.
5. **Test:** set up a mail client (IMAP `mail.steuten-it-solutions.de` 993 SSL/TLS, SMTP 465
   SSL/TLS or 587 STARTTLS, user name = full address) and send to an external mailbox (Gmail:
   *Show original* must say SPF, DKIM and DMARC *PASS*) and to a mail tester. Check the server's
   IP addresses on public blocklists.
6. **Move:** copy the mails of the old IONOS mailbox with `bash server-setup.sh mail-import
   info@steuten-it-solutions.de` (asks for the IONOS password; all folders, read/unread flags
   kept). Then point the MX record of the domain to `mail.steuten-it-solutions.de`, wait a day
   and run `mail-import` once more for mail that still reached IONOS. Mail already on the new
   server stays; nothing is copied twice. Afterwards remove the IONOS part of SPF and
   raise DMARC to `p=quarantine` once the reports look clean.
7. **Cockpit alerts:** in `config.php`, set `alerts.from` to `Cockpit <noreply@steuten-it-solutions.de>`
   (an address that does not exist here gets its bounces rejected).

`/var/vmail` holds the mail; include it in the server backup.

### Mailboxes in Microsoft 365

When the mailboxes move to Microsoft 365, `bash server-setup.sh mail-m365 <MX host>` (the MX
value that the Microsoft 365 admin center shows for the domain) turns this server from the
domain's mailbox server into a relay: Postfix no longer delivers `steuten-it-solutions.de` into
Dovecot but sends everything for it to Microsoft. That covers mail the server creates itself
(cockpit alerts, the website's contact form to `info@`, cron mail to root), mail that still arrives
here because a sender cached the old MX record, and the further domains, whose MX stays on this
server (`info@steuten-it-solutions.com` is rewritten to `info@steuten-it-solutions.de` as before
and then relayed). Only known addresses are accepted, so the server is no open relay. Sending
stays as it is (DKIM `s2026`, the server's SPF entry). Nobody logs in here any more: Dovecot
is stopped and disabled, the submission services (465, 587) are removed and the firewall closes
465, 587 and 993. Port 25 stays open for the further domains and Microsoft's journal reports.
The cockpit sends through `sendmail` or Microsoft Graph and needs no login. The old mailboxes
stay unchanged in `/var/vmail` (and therefore in the backup); their mail is also in the archive
and in Microsoft 365. `mail-password` and `mail-import` refuse to run in this mode.
`bash server-setup.sh mail-m365 off` starts Dovecot again and delivers locally again (rollback).

Order: run `mail-m365` right before the domain's MX record moves to Microsoft. The
forwardings (`invoice@`, `belege@`, `postmaster@`, `abuse@`) must exist as extra addresses in
Microsoft 365 too, because external mail to them no longer passes this server. Mail from other
domains that this server relays (stragglers, the further domains) reaches Microsoft from an IP
address that is not in the sender's SPF record; check the Junk folder after the move.

## Backup

`bash server-setup.sh backup uXXXXX@uXXXXX.your-storagebox.de` sets up an hourly off-site backup
(at :15) with restic to a Hetzner Storage Box over SFTP (port 23). It asks for the Storage Box
password once to install a dedicated SSH key, creates the encrypted repository and runs the first
backup. Each run dumps the database to `/var/backups/cockpit/cockpit-hourly.sql.gz` first, so at
most an hour of data is lost; restic uploads only what changed, so the runs are incremental.
Saved: `/var/vmail`, `/srv/cockpit/app/config`, `/var/backups/cockpit`, `/etc`, `/root`,
`/var/lib/rspamd/dkim`, `/var/lib/cockpit/updates` (packages of the company apps, if any). The 03:15 UTC run prunes: kept are 48 hourly, 7 daily, 5 weekly and
12 monthly snapshots; on Sundays it also checks the repository. A failed run prints its log, which cron mails to root (the admin
mailbox).

- Store `/root/restic-password` in a password manager. Without it nothing can be restored.
- Enable automatic snapshots of the Storage Box in the Hetzner console, so a compromised server
  cannot delete the history.
- Restore: `set -a; . /root/restic.env; set +a; restic restore latest --target /tmp/restore`.

## Mail archive

`bash server-setup.sh archive` (after `mail` and `backup`) sets up a GoBD mail archive with
[piler](https://www.mailpiler.org). Postfix hands a copy of every message it accepts (incoming,
outgoing, local mail of the cockpit) to piler on `127.0.0.1:2525` (`always_bcc`), before any
mail client can delete it. Each recipient accepted by smtpd is noted in an `X-Envelope-To`
header, so Bcc recipients are archived too; the header goes to piler only and is stripped
before any other delivery. Mail already in the mailboxes is imported once.

- piler stores each message compressed, encrypted with `/etc/piler/piler.key` and with its
  digest, and keeps it 3653 days (10 years: vouchers 8 years from the end of the calendar year,
  business letters 6). Deleting in the web interface is off; `pilerpurge` removes messages only
  after their retention period. Searches, logins and views are logged (*Administration → Audit*).
- There is no Debian 13 package: piler is built from the pinned commit `PILER_COMMIT`, Manticore
  (piler's search index) comes from Manticore's repository at `MANTICORE_VERSION` (held), with
  its signing key checked against `MANTICORE_KEY`. To update, change these values after reading
  piler's upgrade notes and run `archive` again.
- Web interface: `https://mail.steuten-it-solutions.de/`, HTTP basic auth (`archiv`) in front of
  piler's own login. `auditor@local` searches all mail, `admin@local` administers. The step writes
  the generated passwords to `/root/piler-access.txt` once: store them, then delete the file.
  Enable two-factor authentication for both accounts under *Settings*. For a tax audit, create
  another auditor account or export with `pilerexport` (EML or ZIP).
- Backup: nightly at 04:15 into its own restic repository `cockpit-archive` on the Storage Box,
  never thinned out: the encrypted messages, `/etc/piler` (with the key), a database dump and
  the access log. The search index can be rebuilt from the messages. Test a restore once a year.
- Running `mail` again keeps the archive's Postfix settings.
- Microsoft 365 journaling: the step also creates a random journal address on
  `mail.steuten-it-solutions.de` (in `/etc/postfix/journal_address`, printed by `mail`). Postfix
  accepts it only from Microsoft's outbound servers (verified reverse DNS
  `*.outbound.protection.outlook.com`), Rspamd skips it, and it is an alias for the archive.
  piler unpacks Exchange journal reports (`X-MS-Journal-Report`) and stores the original with
  all envelope recipients. To use it: give the host `mail.steuten-it-solutions.de` its own MX
  record (`10 mail.steuten-it-solutions.de`), then create a journal rule in Microsoft Purview
  (*Data lifecycle management → Exchange (legacy) → Journal rules*, all messages) with this
  address as recipient, and set an alternate journaling mailbox for undeliverable reports. Send
  a test message inside Microsoft 365 and find it in piler before the domain's MX moves.

## GitHub App (phase 2)

The cron job reads the repositories through a GitHub App and stores them in MariaDB;
pages only read the database.

1. Organisation *Steuten-IT-Solutions* → Settings → Developer settings → GitHub Apps →
   *New GitHub App*. Webhook *Active*: off. Repository permissions, all **read-only**:
   *Actions*, *Contents*, *Metadata*, *Pull requests*. Installable **only on this account**:
   the projects live in the organisation. A private app can only be installed on the
   account that owns it; to also cover a personal account, make the app public (Advanced →
   Make public) or register a second app there — the code reads every installation on the
   configured `accounts`.
2. Install the app on the organisation and select the repositories to show; the selection
   is the project list.
3. Generate a private key, upload it over SFTP to `cockpit/config/github-app.pem`,
   `chmod 600`. Deployments never upload or delete `config/*.pem`.
4. Add the `github` section to `config.php` (see `config.example.php`). Only installations
   on the listed `accounts` are read, so a public app installed by someone else is ignored.
   The client ID is shown on the app's *General* page; a wrong character there makes
   GitHub answer 401 on `/app/installations`.

Repositories that are no longer granted keep their row and notes but disappear from the
dashboard. *Hidden* is a dashboard setting and survives every sync.

## Vercel (phase 3)

The cron job lists the team's Vercel projects and reads each one's latest production
deployment. A project is shown on the card of the GitHub repository it is linked to
(matched by GitHub repository id, else by owner/name); projects whose repository has no
card are listed under *Vercel ohne GitHub-Karte*.

1. Vercel → Account Settings → Tokens → create a token with scope = the team and an
   expiry. Vercel documents no read-only tokens, so it stays in `config.php` only.
2. Add the `vercel` section to `config.php` (see `config.example.php`) with the token and
   the team id (`team_…`, shown under Team Settings → General).

## Releases of the company app (phase 3)

The dashboard shows in a box at the top whether an **early** or **stable** release of
`Steuten-IT-Solutions/Kompanie-App-Template` is running right now, and per channel the last successful release
with its core version and time. Release flow: `docs/RELEASE.md` in the template.

- **Early:** a run of *Kompanien abgleichen* (`kompanien-abgleichen.yml`) on `develop` that publishes, i.e. has a
  job besides `finden` (the `veroeffentlichen (…)` matrix jobs). Runs that find nothing to publish are not shown.
- **Stable:** a run of *Kernversion freigeben* (`kern-freigeben.yml`) on `main`, or a publishing run of
  *Kompanien abgleichen* on `main` (changes of a company repository, companies without a version of the released
  core). In rare cases such a run on `main` publishes to `early` (core not yet in `STABLE_CORE`); the cockpit cannot
  tell from the run and shows it as stable.
- **Version** is the file `VERSION` at the run's commit (the core version, e.g. `0.1.1`), not the version of each
  company (`0.1.1.N`). **Time** is the end of the workflow run. The template stores no time of a promotion, so this
  is the closest exact value; a manual *Versionen steuern* run (promote, withdraw) is not shown.
- A run that failed or was cancelled after the last successful one is shown in red below it.

How it stays current:

- **Webhook** (within seconds): GitHub sends `workflow_run` and `workflow_job` events to
  `https://status.steuten-it-solutions.de/github`; the receiver checks `X-Hub-Signature-256` and stores the run. Right
  after answering it reads, with the app, whether the run publishes and its `VERSION`.
- **The open dashboard** reloads the box every 5 seconds while it is visible (`assets/releases.js`, reads only the
  database). These requests do not count as activity, so the idle timeout still logs you out.
- **Cron** (every 15 minutes and *Jetzt aktualisieren*): reads the latest runs of both workflows and completes them,
  in case a webhook delivery got lost. Runs that publish nothing are kept 30 days, releases 400 days.

Setup:

1. Deploy the cockpit (migration `0010`).
2. GitHub App → *Permissions & events*: *Actions* and *Contents* at least **read** (already needed above). Under
   *Subscribe to events* tick **Workflow run** and **Workflow job**. Under *Webhook* set *Active*, URL
   `https://status.steuten-it-solutions.de/github`, a random **secret** of at least 32 characters, SSL verification on.
   The template repository must be one of the installation's selected repositories.
3. Add the `releases` section to `config.php` with `repo` and the same `webhook_secret` (see `config.example.php`).
   On the own server `cockpit-setup releases [owner/repo]` does this (default
   `Steuten-IT-Solutions/Kompanie-App-Template`): it creates the secret, prints it for step 2 and restarts the
   cockpit. Without the webhook the cron still shows releases within 15 minutes.
   The status subdomain must exist; the `status_reports` section is not needed for this.
4. Check in the app's *Advanced* tab that the `ping` delivery got `200`. A wrong secret gets `401`, a missing
   `releases` section `404`.

## Maintenance contracts of the company apps

The maintenance subscriptions (Wartungsabo, template `docs/RELEASE.md#wartungsabo`) are kept in the ERP as
recurring invoices marked *Wartungsvertrag einer Kompanie-App*, with the app's repository as project (or, for a company without one, chosen at its
update key, see *Update keys*). The customer
gets an invoice per period as usual. "Maintenance until" is the last day already invoiced (the day before the next
invoice); *Verlängert sich automatisch* off means no further invoices, so maintenance ends after that day.

- **KOMPANIE_WARTUNG:** after every save and in every cron run the cockpit writes one line `repo date` per contract
  into this Actions variable of the template repository (`releases.repo`), through the GitHub App with a token
  limited to that repository. Lines of apps without a contract in the ERP are left as they are; a contract deleted
  in the ERP removes its line. The ERP page *Wiederkehrende Rechnungen* shows the list and the last error.
- **In the app:** the receiver answers every accepted signed status report (format 2 and 3) with
  `{"ok": true, "nonce": …, "maintenance": {"until": "2026-12-31", "renewal": {"date": "2027-01-01", "months": 12,
  "amountCents": 12000, "currency": "EUR"}}}` (`renewal` null when it is not renewed, `maintenance` null without a
  contract, missing when the lookup failed). The header `X-Cockpit-Signature: sha256=<hex>` is the HMAC-SHA256 of
  the body with the installation's secret, like the app's own signature, and the nonce is the report's, so only that
  installation can trust and read it. The amount never goes into the public update list or workflow logs.

Setup: GitHub App → *Permissions & events* → *Repository permissions* → **Variables: Read and write**, then accept
the new permissions for the organisation's installation (Organisation → Settings → GitHub Apps → the app →
*Review request*). Needs the `github` and `releases` sections. Without the permission the job reports
"Recht „Variables: Read and write“ fehlt" and nothing else changes.

## Update keys of the company apps

All company apps will get the same package from the template repository instead of one package per company
repository. The cockpit hands it out, and only for a valid **update key**: one per company, kept on the ERP page
*Update-Schlüssel* (`/erp/update-keys`, super users only). Code: `app/server/lib/updates/`, rules in
`app/shared/lib/updateKeys.ts`. The apps and the template's release workflow do not use this yet; until they do,
updates come from the company repositories as before.

- **Key:** `KA-` and 25 characters (125 random bits). Found by its SHA-256; the key itself is stored encrypted with
  the app key, so it can be shown again. *Ersetzen* makes a new one and ends the old one at once. It is a secret:
  never put it into a package or a repository.
- **Identity:** `organisation/name`, as `kompanie` in status and bug reports. Companies with a repository keep its
  name; new ones need none. It never changes. The receivers accept a company with a project card or an update key.
- **State:** follows the maintenance contract chosen at the key. *Active*: all versions, early ones too. *Ended*:
  only versions published until the last day. *No contract* or *blocked*: nothing. The app itself always keeps running.
- **Installations:** one real and one test installation per key; any further one is refused until *Platz freigeben*
  removes an old one.

Protocol, on the status subdomain (errors are `{"error": …, "code": …}`):

| Request | By | Answer |
|---|---|---|
| `POST /updates/check`, header `X-Update-Key`, body `{"installation": "<32 hex>", "version": "0.20.0.8", "test": false}` | app | `kompanie`, `name`, `state`, `offer`, `maintenance` (as in the status answer), `allowed` (versions), `list` (signed update list, null before the first release); 403 `unknown_key`, `blocked`, `no_contract`, `installation_limit` |
| `GET /updates/packages/<version>/<file>`, headers `X-Update-Key`, `X-Installation` | app | the zip; 403 `version_not_included`, `unknown_installation` |
| `POST /updates/packages/<sha256>`, headers `X-Size`, `X-Offset`, `X-Signature`, body: at most 3,000,000 bytes | release workflow | 200 `offset`, 201 when complete, 409 `offset` where to continue |
| `POST /updates/list`, body: the signed list | release workflow | 200; 409 `packages_missing` with the SHA-256 of the packages to upload first; 409 `older` |

- The release workflow needs no password: list and pieces are signed with the template's Ed25519 release key. A piece
  is signed as `kompanie-app-upload\n<sha256>\n<size>\n<offset>\n<sha256 of the piece>`. The cockpit has only the public
  key (`updates.publicKey` in `app/nuxt.config.ts`), so a break-in here cannot sign a foreign package; the apps check
  the same signature. The list must name the template repository (`releases.repo`) as its `kompanie`, because the
  public lists of the single companies carry the same signature.
- Packages are files in `/var/lib/cockpit/updates` (`NUXT_UPDATES_DIR`), named by SHA-256; those the list no longer
  names are deleted after a day. Withdrawn versions are never handed out.
- A request holds the key, a random installation id, the version and whether it is a test system; no member data.

Setup, before the first package is published: `bash server-setup.sh node` creates the folder, and
`bash server-setup.sh backup …` (as before) adds it to the backup.

## Costs (phase 3)

*Kosten* (Nuxt cockpit) is a view of the incoming invoices; nothing is entered there. It sums
a year by invoice date per month, category, supplier and project (split invoices count with
their share). A small business (§ 19 UStG, the company setting) counts the gross amount,
because it cannot deduct input tax; otherwise the net amount. A debit that differed from the
invoice counts as debited, credit notes subtract. Suppliers whose latest invoices (at least
two, up to four, of the last 26 months) came at one interval (1, 3, 6 or 12 months) are
listed as recurring costs with a monthly amount and the next expected invoice, flagged when
it is late (`app/shared/lib/expenses.ts`). The former hand-entered costs (table `costs`) were
dropped in migration 0030; the PHP cockpit's costs page no longer works after that.

With a `vercel` section the cron job also reads `GET /v1/billing/charges` (FOCUS 1.3, JSON
Lines) for the current calendar month (UTC) and shows the charges summed per category,
service and project. Vercel documents the endpoint for Pro and Enterprise teams. A failure
is shown on the page and in the cron status, and the last successful result stays;
`'billing' => false` in the `vercel` section switches the call off. The figures are what the
API reports, not the invoice.

## Status reports (phase 3)

Company apps (Kompanie-Apps, built from `Steuten-IT-Solutions/Kompanie-App-Template`) send
status reports only after an admin agreed under *Einstellungen → Updates*. The protocol is
defined in `docs/STATUSMELDUNGEN.md` there.

- **Format 2** (current): an hourly heartbeat with the traffic light of each area (level
  only), error codes of the last 24 hours, how background tasks run (`cron.kind`), enabled
  areas and the result of the last update; severe errors (`UPDATE_FAILED`, `PHP_FATAL`, …)
  at once as events. No names, contents or error texts.
- **Causes** (format 2, since Kompanie-App-Template#82): `details` holds the causes per error
  code of the last 24 hours with their counts, e.g.
  `{"CALENDAR_FETCH": {"ics_http_404": 2, "ics_timeout": 1}}`; an event carries the cause of
  its code in `detail` (e.g. `download_http_503`) when the app knows one. A cause matches
  `^[a-z][a-z0-9_]{0,63}$` and is built from fixed parts only, never from an error text (those
  stay in the installation's own error log). Older app versions send no `details`: the report
  is accepted with no causes. Invalid `details`, `detail` in a heartbeat, more than 30 codes or
  more than 60 causes per code refuse the whole report (400), like invalid `errors`. The
  cockpit shows the causes next to the error codes, in the history and in event alerts; the
  alert rules themselves do not use them. The authoritative description of all fields is
  `docs/STATUSMELDUNGEN.md` in the template (branch `develop`).
- **Format 3** (since project-cockpit#20, Kompanie-App-Template#175): format 2 plus the usage
  figures `usage` in a heartbeat, sums only:
  `{"users": 42, "active": {"d1": 12, "d7": 30, "d30": 38}, "areas": {"events": 35, "login": 31}}`
  (accounts, accounts active in the last 1, 7 and 30 days, people per area in the last 30 days).
  Whole numbers `0 … 100000` with `d1 ≤ d7 ≤ d30 ≤ users`, area keys `^[a-z]{1,20}$` (unknown
  areas are shown by their key), at most 32 areas; unknown keys inside `usage` are dropped so a
  later app version does not break the reports. Invalid figures or `usage` in an event refuse the
  report (400). A heartbeat without `usage` (format 2) means "no figures", not zero. The cockpit
  keeps the latest figures per installation and one row per installation and UTC day (the day's
  last heartbeat wins) for 400 days, and shows them on the installation page; values from 1 to 4
  are shown as "< 5", since in a small company they could point to a single person. Format 2
  stays accepted until every installation is updated.
- **Test systems** (since Kompanie-App-Template#702): `"test": true` in a report means an admin
  marked the app as a test system. The cockpit shows it with the badge "Test" and starts the text
  of its alerts with "Testsystem:"; the alert rules are the same. Apps that do not send the field
  count as real ones.
- **Format 1** (old, daily, unsigned) is still accepted until every installation is updated
  and shown separately as a hint.

1. **Subdomain:** `status.steuten-it-solutions.de` → folder `cockpit/receiver`, SSL on.
2. Add the `status_reports` section to `config.php` (see `config.example.php`). Without it
   the subdomain answers 404 to everything.
3. In `Kompanie-App-Template` set the repository variable `KOMPANIE_STATUS_URL` to
   `https://status.steuten-it-solutions.de/`. Every company gets a new version with that
   address at the next sync.
4. Optional: `alerts` (e-mail via PHP `mail()`, sender from the cockpit's own domain) and
   `push` (web push to the cockpit on your phone; VAPID key created locally with
   `openssl ecparam -name prime256v1 -genkey -noout -out vapid.pem`, uploaded next to
   `config.php`). Then switch push on per device on the page *Warnungen*. On iPhones push
   works only after adding the cockpit to the home screen.
   `cockpit-setup alerts [address]` does both on the server (default address `info@`).

Signature and limits (format 2):

- Each installation has a random id and a secret. The first report of an unknown
  installation carries the secret (trust on first use); the cockpit stores it encrypted with
  the app key. Every later report must be signed with it (HMAC-SHA256 over the body, header
  `X-Kompanie-Signature`); a secret sent again never replaces the stored one. `sent` must be
  within 10 minutes of the cockpit's clock and `nonce` must be new (replay protection).
- Only repositories of the configured organisation, at most 16 KiB per report, 2000 reports
  per hour in total (both formats) and 2000 installations.
- History: heartbeats, events and resolved alerts are kept 90 days, daily usage figures 400
  days; an installation that has not reported for 90 days is removed with its usage figures.
  One that no longer exists (e.g. after a move) can be removed earlier on its page, once it has
  sent nothing for 2 hours; if it reports again, it registers as a new installation.
- The receiver stores no IP addresses, but the web server's access log does. Check the
  log settings of the hosting package and mention the reports in the companies' privacy
  policy (`docs/OFFENE-PUNKTE.md`, section 3, in the template).

Evaluation (cron, every 15 minutes) and alerts:

- **Red** (alert): a traffic light is `error`; an event in the last 24 hours; no heartbeat
  for 2 hours (`real` cron or WP-Cron) or 24 hours (`pseudo`: tasks run only on page views,
  so a quiet night is no outage); several installations on the same version red at once
  ("Fehlerhäufung nach Release", the hint to withdraw that version).
- **Yellow** (shown, no alert): a traffic light is `warn`, or error codes in the last 24 hours.
- One e-mail and one push when alerts open and when they resolve; no repeats while they stay
  open. Pushes carry no payload: the phone shows "Neue Warnung oder Entwarnung", the details
  are behind the login.
- Pages: overview with a traffic light per installation, *Warnungen* (open and resolved,
  push per device), and a page per installation with its history.

## Bug reports (phase 3)

Company apps let anyone (also guests) report a bug via *? → Fehler melden* (Kompanie-App-Template#64; wire format
in `docs/FEHLERMELDUNGEN.md` there). After an admin of the club forwards it, the app sends the report signed to
`POST /reports` of the status subdomain; the cockpit stores it and shows it on the page *Fehlermeldungen* (`/bug-reports`,
super users only). The `status_reports` section must be present; nothing else has to be set up.

Reports can contain names and screenshots of club members. They therefore **stay on this server**: until December 2026
they became issues in a private GitHub repository, which made GitHub a further processor and kept deleted screenshots in
the Git history. The data processing agreement on the website (`website/vereins-app/auftragsverarbeitung/`) promises
what is described here, so change both together. For the same reason the MCP server has no tool for them.

- **Signature:** like format 2 status reports (`X-Kompanie-Signature`, HMAC-SHA256 with the installation's secret).
  The secret stored from the installation's status reports is used; installations that send no status reports teach
  the cockpit their secret with their first bug report (field `key`, trust on first use, stored encrypted with the app
  key in `report_installations`). A `key` never replaces a stored secret. `sent` within 10 minutes, new `nonce`.
- **Limits:** body at most 3 MB (screenshot at most 2 MB decoded, PNG/JPEG/WebP, checked to be a real image with at
  most 10000 px per edge); 30 reports per hour per IP (keyed hash, never stored in clear), 10 per installation, 200 in
  total. Only companies with a project card or an update key (or no cards synced yet) may register a new installation.
- **Answer:** `201` once the report is stored (`200` with `duplicate` for a report id seen before); the app deletes
  it then.
- **Notice:** an e-mail and a push like for alerts, naming only the club; open reports count on the start page.
- **Retention:** open reports stay until they are done or deleted. Done ones are deleted after 30 days by the background
  job. Deleting removes the whole row; encrypted backups keep it for up to about 12 months (`cockpit-setup backup`).
- **Passing a bug on:** *Text kopieren* copies the report without the name. Read the description before pasting it into
  an issue, as it may name people.

## Invoicing (phase 4, in progress)

Outgoing invoices as ZUGFeRD/Factur-X hybrid PDFs (PDF/A-3 with the EN 16931 XML embedded), built with
`horstoeko/zugferd`. The plan, the legal basis and the open steps are in the project's planning document.

- `src/Invoicing/`: `Invoice`, `InvoiceLine` and `Party` (amounts in cents, quantities in thousandths),
  `ZugferdXml` (CII XML, profile EN 16931), `InvoicePdf` (visual PDF with FPDF, fonts embedded) and
  `HybridInvoice` (merges both). The PDF is drawn from the same object as the XML, because the XML is the
  leading part of a hybrid invoice.
- Small businesses (§ 19 UStG) get VAT category `E` with the exemption note and no VAT; standard rates 19 % and
  7 % and exempt lines are supported for later.
- `resources/fonts/`: DejaVu Sans converted for FPDF (license in `LICENSE-DejaVu.txt`); PDF/A needs embedded fonts.
- CI (`.github/workflows/einvoice.yml`) writes sample invoices with `bin/einvoice-samples.php` and validates them
  with [Mustang](https://www.mustangproject.org/) (schema, EN 16931 schematron, PDF/A-3 via veraPDF). The IONOS webspace
  had no Java, so this check runs before every deployment; on the VPS it could also run server-side later.
- Nothing is reachable from the web yet: no routes, no database tables.

## MCP server

The MCP server is part of the Nuxt cockpit (see `app/README.md`, "MCP server"). The PHP probe described here
earlier (`src/Mcp/Probe.php`) only tested the old IONOS webspace and is not served any more.

## Security model

- Password (Argon2id) **and** TOTP (RFC 6238, SHA-1, 6 digits, 30 s, ±1 step); a code
  is accepted once only (`totp_last_step`).
- 10 single-use recovery codes, stored as HMAC-SHA256 with the app key.
- TOTP secrets encrypted at rest (libsodium secretbox, app key).
- Throttling: 5 failures per account or 20 per IP within 15 minutes block further attempts.
  IPs and usernames are stored only as keyed hashes.
- Sessions: files in `var/sessions`, cookie `__Host-cockpit` (Secure, HttpOnly,
  SameSite=Strict), new ID on every privilege change, 2 h idle / 12 h absolute timeout.
- CSRF token on every POST; strict CSP without inline scripts or styles; HSTS; `noindex`.
- Errors are logged server-side; the browser sees a generic message.

### Protected main branch

`main` deploys to production, and `cockpit-setup` on the server downloads its scripts from `main`
and runs them as root, so nobody may change `main` without a pull request. A repository ruleset
(Settings → Rules → Rulesets) named `main` enforces it:

- Enforcement status *Active*, no bypass list, target *Default branch*.
- *Restrict deletions*, *Block force pushes*, *Require a pull request before merging* with
  0 required approvals (there is only one maintainer, who cannot approve their own pull requests).
- No required status checks: `deploy.yml` runs all checks again before it deploys, and the
  screenshot workflow merges its pull request at once (pull requests opened with `GITHUB_TOKEN`
  start no checks, so required checks would block it forever).

The screenshot workflow also needs Settings → Actions → General → Workflow permissions →
*Allow GitHub Actions to create and approve pull requests*.

## Development

```bash
composer install
composer check     # lint + PHPStan + PHPUnit
```

For a local run you need MariaDB and a `config/config.php` pointing at it:

```bash
php cron/run.php                                  # applies migrations
php -S 127.0.0.1:8080 -t public public/index.php  # assets are not served this way
```
