import { canOpen, type Role } from './access'
import { priceText } from './erp'

// The global search (header field, Ctrl+K). Pure, so it is unit tested: the server uses it to
// search the records (server/api/erp/search.get.ts), the browser to search the pages and
// settings below without asking the server.

/** What a hit is; decides the group and the icon in the search window. */
export type SearchKind = 'page' | 'setting' | 'customer' | 'supplier' | 'article' | 'invoice' | 'quote' | 'order' | 'job'
  | 'incoming' | 'subscription' | 'time' | 'project'

export interface SearchHit {
  kind: SearchKind
  /** Main line, e.g. "R-2026-0001" or "Muster GmbH". */
  title: string
  /** Second line, e.g. customer, date and amount. */
  detail: string
  /** Where clicking the hit leads (a path in the cockpit). */
  to: string
}

/** A record as the search sees it: its hit plus the text it can be found by. */
export interface SearchEntry extends SearchHit {
  /** Everything the record can be found by; the title counts too. */
  text: string
}

/** Headings of the groups in the search window, in this order (also the order of `byGroup`). */
export const SEARCH_GROUPS: Record<SearchKind, { label: string, icon: string }> = {
  page: { label: 'Seiten', icon: 'i-lucide-layout-grid' },
  setting: { label: 'Einstellungen', icon: 'i-lucide-settings' },
  // Master data before documents: a supplier comes before its incoming invoices.
  customer: { label: 'Kunden', icon: 'i-lucide-users' },
  supplier: { label: 'Lieferanten', icon: 'i-lucide-truck' },
  article: { label: 'Artikel', icon: 'i-lucide-package' },
  project: { label: 'Projekte', icon: 'i-lucide-folder-git-2' },
  // Documents
  invoice: { label: 'Rechnungen', icon: 'i-lucide-file-text' },
  quote: { label: 'Angebote', icon: 'i-lucide-file-pen' },
  order: { label: 'Auftragsbestätigungen', icon: 'i-lucide-file-check' },
  job: { label: 'Aufträge', icon: 'i-lucide-signature' },
  incoming: { label: 'Eingangsrechnungen', icon: 'i-lucide-inbox' },
  subscription: { label: 'Wiederkehrende Rechnungen', icon: 'i-lucide-repeat' },
  time: { label: 'Zeiten', icon: 'i-lucide-clock' },
}

/** Lower case without accents, so "muller" also finds "Müller" and "strasse" finds "Straße". */
export function fold(text: string): string {
  return text.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
}

/** The words of a query, folded; empty words dropped. */
export function searchWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(w => w !== '')
}

/**
 * How well a text matches: null if any word is missing (every word must occur, e.g.
 * "muster 2026"), else a score; higher is better. A title starting with the query ranks first,
 * then titles containing a word at a word start, then matches anywhere.
 */
export function matchScore(words: string[], title: string, text: string): number | null {
  if (words.length === 0) return null
  const t = fold(title)
  const all = `${t} ${fold(text)}`
  if (!words.every(w => all.includes(w))) return null
  let score = 0
  if (t.startsWith(words.join(' '))) score += 100
  for (const w of words) {
    if (t.includes(w)) score += 10
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}`, 'u').test(t)) score += 5
  }
  return score
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Position of a kind in SEARCH_GROUPS: master data comes before documents. */
export function groupRank(kind: SearchKind): number {
  return Object.keys(SEARCH_GROUPS).indexOf(kind)
}

const MASTER_DATA: SearchKind[] = ['customer', 'supplier', 'article', 'project']

/**
 * Cuts the server's hits (best first) to a list for the search window, ordered by group
 * (SEARCH_GROUPS) and within a group best first. Master data and documents are cut
 * separately, so a supplier is never pushed out by many of its incoming invoices.
 */
export function limitByGroup(hits: SearchHit[], masterLimit = 15, documentLimit = 40): SearchHit[] {
  const master = hits.filter(h => MASTER_DATA.includes(h.kind)).slice(0, masterLimit)
  const documents = hits.filter(h => !MASTER_DATA.includes(h.kind)).slice(0, documentLimit)
  return [...master, ...documents]
    .map((hit, index) => ({ hit, index }))
    .sort((a, b) => groupRank(a.hit.kind) - groupRank(b.hit.kind) || a.index - b.index)
    .map(r => r.hit)
}

/** The best hits for a query, best first; ties keep the order of `entries`. */
export function search(entries: SearchEntry[], query: string, limit = 30): SearchHit[] {
  const words = searchWords(query)
  if (words.length === 0) return []
  return entries
    .map((entry, index) => ({ entry, index, score: matchScore(words, entry.title, entry.text) }))
    .filter((r): r is { entry: SearchEntry, index: number, score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ entry }) => ({ kind: entry.kind, title: entry.title, detail: entry.detail, to: entry.to }))
}

/** Amount as text in both spellings, so "119", "119,00" and "1.190,00" find it. */
export function amountText(cents: number): string {
  const plain = priceText(cents)
  const grouped = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)
  return plain === grouped ? plain : `${plain} ${grouped}`
}

/** A date (YYYY-MM-DD) in both spellings, so "2026-11" and "29.11.2026" find it. */
export function dateText(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return ''
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${iso.slice(0, 10)} ${d}.${m}.${y}`
}

/**
 * The cockpit's pages and the ERP's settings, with the words they can be found by. Fixed text,
 * searched in the browser. When a page or setting moves, change its `to` here.
 */
export const SEARCH_PAGES: SearchEntry[] = [
  // Pages
  { kind: 'page', title: 'Start', detail: 'Übersicht', to: '/', text: 'erp übersicht start dashboard heute offene posten umsatz' },
  { kind: 'page', title: 'Projekte', detail: 'Betrieb', to: '/projects', text: 'github repositories vercel releases kompanie installationen' },
  { kind: 'page', title: 'Warnungen', detail: 'Betrieb', to: '/alerts', text: 'alerts statusmeldungen fehler kompanie app push benachrichtigungen' },
  { kind: 'page', title: 'Fehlermeldungen', detail: 'Betrieb', to: '/bug-reports', text: 'fehler melden bug meldung kompanie-app vereins-app bildschirmfoto screenshot support' },
  { kind: 'page', title: 'Kosten', detail: 'Betrieb', to: '/costs', text: 'ausgaben vercel abrechnung laufende wiederkehrende abos lieferanten kategorien' },
  { kind: 'page', title: 'Rechnungen', detail: 'ERP', to: '/erp/invoices', text: 'ausgangsrechnungen liste' },
  { kind: 'page', title: 'Offene Rechnungen', detail: 'ERP · Rechnungen', to: '/erp/invoices?filter=unpaid', text: 'unbezahlt offene posten zahlungseingang' },
  { kind: 'page', title: 'Überfällige Rechnungen', detail: 'ERP · Rechnungen', to: '/erp/invoices?filter=overdue', text: 'mahnung zahlungserinnerung fällig' },
  { kind: 'page', title: 'Rechnungsentwürfe', detail: 'ERP · Rechnungen', to: '/erp/invoices?filter=draft', text: 'entwurf' },
  { kind: 'page', title: 'Neue Rechnung', detail: 'ERP · Rechnungen', to: '/erp/invoice?id=new', text: 'rechnung schreiben erstellen anlegen' },
  { kind: 'page', title: 'Angebote', detail: 'ERP · Angebote & AB', to: '/erp/sales?kind=quote', text: 'angebot kostenvoranschlag' },
  { kind: 'page', title: 'Neues Angebot', detail: 'ERP · Angebote & AB', to: '/erp/sales-document?id=new&kind=quote', text: 'angebot schreiben erstellen anlegen' },
  { kind: 'page', title: 'Auftragsbestätigungen', detail: 'ERP · Angebote & AB', to: '/erp/sales?kind=order', text: 'auftragsbestätigung ab angebot' },
  { kind: 'page', title: 'Neue Auftragsbestätigung', detail: 'ERP · Angebote & AB', to: '/erp/sales-document?id=new&kind=order', text: 'auftrag erstellen anlegen' },
  { kind: 'page', title: 'Aufträge', detail: 'ERP', to: '/erp/orders', text: 'auftrag au ohne angebot termin link bestätigen privatkunde widerruf' },
  { kind: 'page', title: 'Neuer Auftrag', detail: 'ERP · Aufträge', to: '/erp/order?id=new', text: 'auftrag erstellen anlegen' },
  { kind: 'page', title: 'Unterschriften', detail: 'ERP', to: '/erp/signatures', text: 'unterschrift unterschreiben signatur vor ort kunde agb widerruf tablet handy stundensatz vereinbarung rahmenvertrag beratung support link bestätigen' },
  { kind: 'page', title: 'Zeiten', detail: 'ERP', to: '/erp/time', text: 'zeiterfassung stunden aufwand abrechnen' },
  { kind: 'page', title: 'Wiederkehrende Rechnungen', detail: 'ERP', to: '/erp/subscriptions', text: 'abo abonnement monatlich jährlich wartung hosting' },
  { kind: 'page', title: 'Bestellungen', detail: 'ERP', to: '/erp/app-orders', text: 'bestellung bestellungen vereins-app kompanie-app webseite bestellformular annehmen ablehnen verein kauf' },
  { kind: 'page', title: 'Ablage', detail: 'ERP', to: '/erp/inbox', text: 'ablage ablegen hochladen upload datei dateien einwerfen teilen beleg foto scan pdf kontoauszug überweisung posteingang' },
  { kind: 'page', title: 'Eingangsrechnungen', detail: 'ERP', to: '/erp/incoming', text: 'belege ausgaben lieferanten rechnung erfassen hochladen postfach' },
  { kind: 'page', title: 'Kunden', detail: 'ERP', to: '/erp/customers', text: 'kontakte adressen kunde anlegen sprache englisch english' },
  { kind: 'page', title: 'Artikel', detail: 'ERP', to: '/erp/articles', text: 'katalog leistungen produkte preise preisliste sonderpreis kundenpreis' },
  { kind: 'page', title: 'Zahlungsbedingungen', detail: 'ERP', to: '/erp/payment-terms', text: 'zahlungsziel skonto zahlungsfrist netto tage fälligkeit' },
  { kind: 'page', title: 'Kundenkategorien', detail: 'ERP', to: '/erp/customer-categories', text: 'kategorie privat verein firma kundengruppe preisgruppe preise' },
  { kind: 'page', title: 'Kontoauszüge', detail: 'ERP', to: '/erp/bank', text: 'bank konto kontoauszug camt umsätze abbuchung lastschrift geldeingang zahlungseingang zuordnen bezahlt privatkonto einlage' },
  { kind: 'page', title: 'Lieferanten', detail: 'ERP', to: '/erp/suppliers', text: 'lieferant kreditoren anbieter adressen' },
  { kind: 'page', title: 'Auswertung', detail: 'ERP', to: '/erp/reports', text: 'bericht euer einnahmen überschuss umsatzsteuer export steuerberater datev csv' },
  { kind: 'page', title: 'Umsatzsteuer', detail: 'ERP', to: '/erp/vat', text: 'umsatzsteuer-voranmeldung voranmeldung ustva elster finanzamt 13b reverse charge kennzahl wechselkurs bmf' },
  { kind: 'page', title: 'Fahrten', detail: 'ERP', to: '/erp/trips', text: 'fahrt fahrtkosten kilometer km kilometerpauschale auto pkw privatauto kundenbesuch reisekosten eür' },
  { kind: 'page', title: 'Update-Schlüssel', detail: 'Betrieb', to: '/erp/update-keys', text: 'schlüssel key lizenz update updates kompanie app wartung sperren installation testinstallation version' },
  { kind: 'page', title: 'Jahresabschluss', detail: 'ERP', to: '/erp/annual', text: 'eür euer anlage einnahmenüberschussrechnung gewinn verlust entnahme einlage bezahlt von privat steuererklärung umsatzsteuererklärung jahreserklärung elster finanzamt homeoffice tagespauschale' },
  { kind: 'page', title: 'Anlagen', detail: 'ERP', to: '/erp/assets', text: 'anlagen anlagenverzeichnis abschreibung afa gwg geringwertige wirtschaftsgüter sammelposten laptop computer einlage eür aveür' },
  { kind: 'page', title: 'Einstellungen', detail: 'ERP', to: '/erp/settings', text: 'einstellungen konfiguration' },
  { kind: 'page', title: 'Mein Kalender', detail: 'Konto', to: '/calendar', text: 'kalender calendar termine woche wochenansicht outlook blocker termine google outlook ical ics bookings terminbuchung verfügbarkeit beschäftigt synchronisieren abgleich' },
  { kind: 'page', title: 'Verbundene Apps', detail: 'Konto', to: '/connections', text: 'claude mcp ki connector verbindung trennen zugriff oauth' },

  // Settings (ERP → Einstellungen): the tab in ?tab=, the card as #anchor.
  { kind: 'setting', title: 'Benutzer und Rollen', detail: 'Einstellungen · Benutzer', to: '/erp/settings?tab=benutzer#benutzer', text: 'benutzer anlegen einladen rollen rechte super einkauf verkauf zugang vorname mitarbeiter deaktivieren zurücksetzen' },
  { kind: 'setting', title: 'Firmendaten', detail: 'Einstellungen · Firma', to: '/erp/settings?tab=firma#firma-daten', text: 'firma name unternehmen inhaber inhabername vorname nachname ansprechpartner adresse straße plz ort e-mail telefon website' },
  { kind: 'setting', title: 'Steuernummer und USt-IdNr.', detail: 'Einstellungen · Steuern und Bank', to: '/erp/settings?tab=firma#firma-steuern', text: 'steuern ust-idnr umsatzsteuer-id vat finanzamt' },
  { kind: 'setting', title: 'Kleinunternehmerregelung', detail: 'Einstellungen · Steuern und Bank', to: '/erp/settings?tab=firma#firma-steuern', text: '§ 19 ustg keine umsatzsteuer befreiungsgrund steuerbefreiung 0 %' },
  { kind: 'setting', title: 'Zahlungsziel ohne Zahlungsbedingung', detail: 'Einstellungen · Steuern und Bank', to: '/erp/settings?tab=firma#firma-steuern', text: 'tage fälligkeit zahlungsfrist' },
  { kind: 'setting', title: 'Bankverbindung', detail: 'Einstellungen · Steuern und Bank', to: '/erp/settings?tab=firma#firma-steuern', text: 'iban bic bank konto' },
  { kind: 'setting', title: 'E-Mail-Absender', detail: 'Einstellungen · E-Mail', to: '/erp/settings?tab=belege#belege-absender', text: 'absender versand mail von rechnung@ info@ eigener absender je beleg' },
  { kind: 'setting', title: 'Text der E-Mail', detail: 'Einstellungen · E-Mail', to: '/erp/settings?tab=belege#belege-texte', text: 'mailtexte vorlage platzhalter anschreiben eigener text je beleg standardtext englisch english sprache' },
  { kind: 'setting', title: 'AGB', detail: 'Einstellungen · E-Mail', to: '/erp/settings?tab=belege#belege-agb', text: 'allgemeine geschäftsbedingungen haftung haftungsklausel angebot anhang' },
  { kind: 'setting', title: 'Widerrufsbelehrung', detail: 'Einstellungen · E-Mail', to: '/erp/settings?tab=belege#belege-widerruf', text: 'widerruf widerrufsrecht widerrufsformular verbraucher privatkunden belehrung anhang' },
  { kind: 'setting', title: 'Logo', detail: 'Einstellungen · Firma', to: '/erp/settings?tab=firma#firma-logo', text: 'logo bild briefkopf svg png hochladen' },
  { kind: 'setting', title: 'Postfach für Eingangsrechnungen', detail: 'Einstellungen · Postfach', to: '/erp/settings?tab=postfach#postfach', text: 'imap mailserver abruf benutzer passwort eingangsrechnung@ belege jetzt abrufen' },
  { kind: 'setting', title: 'Microsoft 365', detail: 'Einstellungen · Microsoft 365', to: '/erp/settings?tab=microsoft#microsoft365', text: 'graph entra azure m365 outlook exchange mandant tenant client-id anwendungs-id app-registrierung senden abrufen verbindung testen' },
  { kind: 'setting', title: 'Zertifikat für Microsoft 365', detail: 'Einstellungen · Microsoft 365', to: '/erp/settings?tab=microsoft#microsoft365', text: 'zertifikat certificate entra erneuern ablauf herunterladen' },
]

/** The pages and settings the roles open. */
export function pagesFor(roles: Role[]): SearchEntry[] {
  return SEARCH_PAGES.filter(p => canOpen(roles, p.to))
}

/** Pages and settings matching a query, best first (searched in the browser). */
export function searchPages(query: string, roles: Role[], limit = 8): SearchHit[] {
  return search(pagesFor(roles), query, limit)
}
