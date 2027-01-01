<script setup lang="ts">
import { day, MAIL_SENDERS, MAIL_TEXTS, mailTextField } from '#shared/lib/erp'
import { type Language, LANGUAGES } from '#shared/lib/language'
import type { CompanySettings, GraphCertificateInfo, GraphSettings, MailboxSettings } from '#shared/types/erp'

// Own company data, printed on every document and copied into each invoice when it
// is finalized (later changes do not touch issued invoices). Also the logo, the e-mail
// senders and texts, the mailbox for incoming invoices, Microsoft 365 and the users.
useHead({ title: 'ERP-Einstellungen · Cockpit' })

// One page with tabs instead of one long page. The tab is kept in the address (?tab=…),
// so a reload or a link (e.g. from the search) opens the same tab.
const TABS = [
  { value: 'firma', label: 'Firma', icon: 'i-lucide-building-2' },
  { value: 'belege', label: 'E-Mail', icon: 'i-lucide-mail' },
  { value: 'postfach', label: 'Postfach', icon: 'i-lucide-inbox' },
  { value: 'microsoft', label: 'Microsoft 365', icon: 'i-lucide-cloud' },
  { value: 'benutzer', label: 'Benutzer', icon: 'i-lucide-users-round' },
]
const view = useListState({ tab: 'firma' }, { tab: TABS.map(t => t.value) })
const { data, refresh } = await useFetch<{ settings: CompanySettings | null, defaultMailText: string, defaultMailTextEn: string }>('/api/erp/settings')
const { busy, run } = useAction()

const form = reactive({
  name: '', ownerName: '', contactName: '', street: '', postcode: '', city: '', country: 'DE', email: '', phone: '', website: '',
  taxNumber: '', vatId: '', iban: '', bic: '', bankName: '', smallBusiness: true, paymentDays: '14',
  exemptionReason: '', exemptionReasonEn: '', mailFrom: '', mailFromInvoice: '', mailFromCancellation: '', mailFromReminder: '', mailFromQuote: '',
  mailFromOrder: '', mailText: '', mailTextInvoice: '', mailTextCancellation: '', mailTextQuote: '', mailTextOrder: '',
  mailTextEn: '', mailTextInvoiceEn: '', mailTextCancellationEn: '', mailTextQuoteEn: '', mailTextOrderEn: '', termsText: '',
})
// The e-mail texts exist once per language (the customer's language decides which one is
// sent); this switch only chooses which set is shown for editing.
const textLanguage = ref<Language>('de')
const languageTabs = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))
const generalField = computed(() => mailTextField('general', textLanguage.value))
function fill() {
  const s = data.value?.settings
  if (!s) {
    form.mailText = data.value?.defaultMailText ?? ''
    form.mailTextEn = data.value?.defaultMailTextEn ?? ''
    return
  }
  for (const key of Object.keys(form) as (keyof typeof form)[]) {
    const value = s[key as keyof CompanySettings]
    if (key === 'smallBusiness') form.smallBusiness = Boolean(value)
    else if (key === 'paymentDays') form.paymentDays = String(value)
    else (form as Record<string, unknown>)[key] = value ?? ''
  }
  if (form.mailText === '') form.mailText = data.value?.defaultMailText ?? ''
  if (form.mailTextEn === '') form.mailTextEn = data.value?.defaultMailTextEn ?? ''
}
fill()

// Company data, senders and texts save themselves shortly after each change (no button), once
// they exist. The very first time (nothing stored yet) the "Speichern" button creates them.
const error = ref<string | null>(null)
const body = () => ({ ...form, paymentDays: Number(form.paymentDays) })
const auto = useAutoSave({
  values: body,
  save: async () => {
    await cockpitSend('PUT', '/api/erp/settings', body())
  },
  saved: refresh,
  enabled: () => Boolean(data.value?.settings),
})
async function save() {
  if (data.value?.settings) {
    await auto.flush()
    return
  }
  error.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ message: string }>('PUT', '/api/erp/settings', body())
    useNotice().ok(result.message)
    await refresh()
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}

// The logo is sent as a file upload (multipart), not as JSON.
const logoVersion = ref(Date.now())
const csrf = computed(() => useCockpitSession().value?.csrf ?? '')
async function uploadLogo(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file === undefined) return
  const body = new FormData()
  body.append('logo', file)
  const result = await run('logo', () => $fetch<{ message: string }>('/api/erp/logo', { method: 'POST', body, headers: { 'X-CSRF-Token': csrf.value } }))
  input.value = ''
  if (result !== null) {
    logoVersion.value = Date.now()
    await refresh()
  }
}
// The mailbox for incoming invoices (fetched every 15 minutes, see server/lib/erp/mailbox.ts).
const { data: mailbox, refresh: refreshMailbox } = await useFetch<MailboxSettings>('/api/erp/mailbox')
const mailboxForm = reactive({ host: mailbox.value?.host ?? 'mail.steuten-it-solutions.de', user: mailbox.value?.user ?? '', password: '' })
async function saveMailbox() {
  if (await run('mailbox', () => cockpitSend('PUT', '/api/erp/mailbox', { ...mailboxForm })) !== null) {
    mailboxForm.password = ''
    await refreshMailbox()
  }
}
async function fetchMailbox() {
  await run('mailbox-fetch', () => cockpitSend('POST', '/api/erp/mailbox/fetch'))
}

// Microsoft 365 (server/lib/graph): the Entra app the cockpit signs in with by certificate,
// to fetch the mailbox and to send e-mails. Off until switched on here; then IMAP and the
// server's sendmail are no longer used for that part.
const { data: graph, refresh: refreshGraph } = await useFetch<GraphSettings>('/api/erp/graph')
const graphForm = reactive({
  tenantId: graph.value?.tenantId ?? '',
  clientId: graph.value?.clientId ?? '',
  appObjectId: graph.value?.appObjectId ?? '',
  mailbox: graph.value?.mailbox ?? 'eingangsrechnung@steuten-it-solutions.de',
  fetchEnabled: graph.value?.fetchEnabled ?? false,
  sendEnabled: graph.value?.sendEnabled ?? false,
})
const CERT_STATUS: Record<GraphCertificateInfo['status'], { label: string, color: 'success' | 'warning' | 'neutral' }> = {
  pending: { label: 'Noch nicht bestätigt', color: 'warning' },
  active: { label: 'Aktiv', color: 'success' },
  retiring: { label: 'Ersetzt, wird entfernt', color: 'neutral' },
  retired: { label: 'Entfernt', color: 'neutral' },
}
async function saveGraph() {
  if (await run('graph', () => cockpitSend('PUT', '/api/erp/graph', { ...graphForm })) === null) {
    // Refused (e.g. switched on too early): show the stored state again.
    graphForm.fetchEnabled = graph.value?.fetchEnabled ?? false
    graphForm.sendEnabled = graph.value?.sendEnabled ?? false
  }
  await refreshGraph()
}
async function testGraph() {
  await run('graph-test', () => cockpitSend('POST', '/api/erp/graph/test'))
  await refreshGraph()
}
async function createCertificate() {
  if (await run('graph-cert', () => cockpitSend('POST', '/api/erp/graph/certificate')) !== null) await refreshGraph()
}

// The terms (AGB) as customers get them; unsaved changes are saved first.
const { open: openFile, openTab, busy: fileBusy } = useOpenFile()
async function previewTerms() {
  const tab = openTab()
  if (await auto.flush()) await openFile('/api/erp/terms', tab)
  else tab?.close()
}

async function removeLogo() {
  if (await run('logo-delete', () => cockpitSend('DELETE', '/api/erp/logo')) !== null) await refresh()
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>
      Einstellungen
    </PageTitle>
    <!-- Only the tab bar; the panels below are shown by the chosen tab. On a phone the bar
         scrolls sideways instead of squeezing the labels. -->
    <UTabs v-model="view.tab" :items="TABS" :content="false" variant="link" :ui="{ list: 'overflow-x-auto', trigger: 'shrink-0', leadingIcon: 'hidden sm:inline-flex' }" />
    <UAlert v-if="error" color="error" variant="subtle" :title="error" role="alert" />

    <!-- Company data, senders and texts are one record, saved together from either tab. -->
    <form v-if="view.tab === 'firma'" class="grid gap-4 lg:grid-cols-2" @submit.prevent="save">
      <UCard id="firma-daten">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Firma
          </h2>
        </template>
        <div class="space-y-3">
          <UFormField label="Name des Unternehmens" required>
            <UInput v-model="form.name" :maxlength="100" class="w-full" />
          </UFormField>
          <!-- A sole proprietorship trades under a name that is not a legal name, so the owner's
               full name must be on every invoice (§ 14 Abs. 4 Nr. 1 UStG). It is printed beside
               the company name on all documents; a GmbH leaves it empty. -->
          <UFormField label="Inhaber (Vor- und Nachname)" hint="bei Einzelunternehmen" help="Steht auf Rechnungen, Angeboten und Auftragsbestätigungen neben dem Firmennamen. Pflicht, wenn dein Unternehmen nicht im Handelsregister steht.">
            <UInput v-model="form.ownerName" :maxlength="100" class="w-full" />
          </UFormField>
          <UFormField label="Ansprechpartner" hint="optional" help="Für Rückfragen in der E-Rechnung und als Absender in E-Mails.">
            <UInput v-model="form.contactName" :maxlength="100" class="w-full" />
          </UFormField>
          <UFormField label="Straße und Hausnummer" required>
            <UInput v-model="form.street" :maxlength="100" class="w-full" />
          </UFormField>
          <div class="grid grid-cols-3 gap-3">
            <UFormField label="PLZ" required>
              <UInput v-model="form.postcode" :maxlength="10" class="w-full" />
            </UFormField>
            <UFormField label="Ort" required class="col-span-2">
              <UInput v-model="form.city" :maxlength="100" class="w-full" />
            </UFormField>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField label="E-Mail" hint="für Rückfragen">
              <UInput v-model="form.email" type="email" class="w-full" />
            </UFormField>
            <UFormField label="Telefon" hint="optional">
              <UInput v-model="form.phone" :maxlength="50" class="w-full" />
            </UFormField>
          </div>
          <UFormField label="Website" hint="optional">
            <UInput v-model="form.website" :maxlength="190" class="w-full" />
          </UFormField>
        </div>
      </UCard>

      <UCard id="firma-steuern">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Steuern und Bank
          </h2>
        </template>
        <div class="space-y-3">
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField label="Steuernummer">
              <UInput v-model="form.taxNumber" :maxlength="30" class="w-full" />
            </UFormField>
            <UFormField label="USt-IdNr.">
              <UInput v-model="form.vatId" :maxlength="20" placeholder="DE…" class="w-full" />
            </UFormField>
          </div>
          <p class="text-xs text-muted">
            Auf jeder Rechnung muss die Steuernummer oder die USt-IdNr. stehen (§ 14 Abs. 4 Nr. 2 UStG). Eines der beiden Felder genügt, du kannst auch beide ausfüllen.
          </p>
          <USwitch v-model="form.smallBusiness" label="Kleinunternehmer nach § 19 UStG (keine Umsatzsteuer)" />
          <UFormField v-if="!form.smallBusiness" label="Befreiungsgrund für Positionen mit 0 %" hint="z. B. Steuerbefreiung nach § 4 Nr. … UStG">
            <UInput v-model="form.exemptionReason" :maxlength="255" class="w-full" />
          </UFormField>
          <UFormField v-if="!form.smallBusiness" label="Befreiungsgrund auf Englisch" hint="optional" help="Für Kunden mit englischen Belegen; leer: der deutsche Text.">
            <UInput v-model="form.exemptionReasonEn" :maxlength="255" class="w-full" />
          </UFormField>
          <UFormField label="Zahlungsziel (Tage)" help="Nur wenn es keine Standard-Zahlungsbedingung gibt. Zahlungsziel und Skonto legst du unter ERP → Zahlungsbedingungen fest.">
            <UInput v-model="form.paymentDays" type="number" min="0" max="120" class="w-full" />
          </UFormField>
          <UFormField label="IBAN" required>
            <UInput v-model="form.iban" :maxlength="42" class="w-full" />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField label="BIC" hint="optional">
              <UInput v-model="form.bic" :maxlength="11" class="w-full" />
            </UFormField>
            <UFormField label="Bank" hint="optional">
              <UInput v-model="form.bankName" :maxlength="100" class="w-full" />
            </UFormField>
          </div>
        </div>
      </UCard>

      <div class="lg:col-span-2">
        <AutoSaveStatus v-if="data.settings" :auto="auto" />
        <UButton v-else type="submit" :loading="busy === 'save'">
          Speichern
        </UButton>
      </div>
    </form>
    <div v-if="view.tab === 'firma'" class="grid gap-4 lg:grid-cols-2">
      <UCard id="firma-logo" class="lg:col-span-2">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Logo
          </h2>
        </template>
        <div class="space-y-3">
          <img v-if="data.settings?.hasLogo" :src="`/api/erp/logo?v=${logoVersion}`" alt="Logo" class="max-h-20 max-w-64 rounded border border-default bg-white p-2">
          <p v-else class="text-sm text-muted">
            Noch kein Logo. Es erscheint oben links auf Rechnungen, Angeboten und Auftragsbestätigungen.
          </p>
          <p class="text-xs text-muted">
            PNG, JPEG oder SVG, höchstens 1 MB. Gedruckt wird es höchstens 70 × 25 mm groß; am besten ein breites Bild mit transparentem oder weißem Hintergrund. Ein SVG wird beim Hochladen in ein scharfes PNG (600 dpi) umgewandelt; Schrift darin am besten vorher in Pfade umwandeln.
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <label class="cursor-pointer">
              <span class="sr-only">Logo hochladen</span>
              <input type="file" accept="image/png,image/jpeg,image/svg+xml,.svg" class="text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-primary/15 file:px-4 file:py-2 file:font-medium file:text-primary" :disabled="!data.settings || busy === 'logo'" @change="uploadLogo">
            </label>
            <UButton v-if="data.settings?.hasLogo" size="sm" color="neutral" variant="ghost" :loading="busy === 'logo-delete'" @click="removeLogo">
              Entfernen
            </UButton>
          </div>
          <p v-if="!data.settings" class="text-xs text-muted">
            Speichere zuerst die Firmendaten.
          </p>
        </div>
      </UCard>
    </div>

    <form v-if="view.tab === 'belege'" class="grid gap-4 lg:grid-cols-2" @submit.prevent="save">
      <UCard id="belege-absender">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Absender
          </h2>
        </template>
        <div class="space-y-3">
          <UFormField label="Absender" help="Muss ein Postfach auf deinem Mailserver bzw. bei Microsoft 365 sein, z. B. Steuten IT Solutions <rechnung@steuten-it-solutions.de>.">
            <UInput v-model="form.mailFrom" :maxlength="190" class="w-full" />
          </UFormField>
          <!-- Optional own sender per kind of document; empty uses the general sender above. -->
          <fieldset class="space-y-3">
            <legend class="text-sm font-medium text-highlighted">
              Eigener Absender je Beleg
            </legend>
            <p class="text-xs text-muted">
              Leer lassen, dann gilt der Absender oben. Nimm nur Adressen, die dein Mailserver für den Versand erlaubt, sonst landen die Mails im Spam.
            </p>
            <UFormField v-for="sender in MAIL_SENDERS" :key="sender.kind" :label="sender.label" hint="optional">
              <UInput v-model="form[sender.field]" :maxlength="190" :placeholder="form.mailFrom || 'Name <adresse@…>'" class="w-full" />
            </UFormField>
          </fieldset>
        </div>
      </UCard>

      <UCard id="belege-texte">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Text der E-Mails
          </h2>
        </template>
        <div class="space-y-3">
          <!-- Which language's texts are edited; each customer gets the texts of their language. -->
          <UTabs v-model="textLanguage" :items="languageTabs" :content="false" variant="pill" size="sm" />
          <p class="text-xs text-muted">
            Jeder Kunde bekommt die Texte in seiner Sprache (Kunden → Sprache).
            Platzhalter: {anrede} (z. B. „Sehr geehrter Herr Müller,“ aus Anrede und Nachname des Kunden bzw. Ansprechpartners, sonst „Sehr geehrte Damen und Herren,“), {unser_dokument} (passend zur Belegart, z. B. „unsere Rechnung“, „unser Angebot“), {dokument}, {nummer}, {betrag}, {faellig} (Fälligkeit bzw. „gültig bis“ beim Angebot), {absender}.
            Mit Gestaltung: {uebersicht} (Kasten mit Nummer, Datum, Betrag und bei offenen Rechnungen der Bankverbindung), {zahlung} (Satz mit Zahlungsziel und Skonto, bei bezahlten Rechnungen der Hinweis, dass nichts mehr fällig ist; bei Auftrag, Storno und Korrektur der passende Satz dazu), {agb} (Hinweis auf die beigefügten AGB und bei Privatkunden die Widerrufsbelehrung, sonst leer), {signatur} (Signatur mit Logo, Name und Kontaktdaten aus dem Reiter „Firma“).
            <template v-if="textLanguage === 'en'">
              Auf Englisch werden sie englisch gefüllt: „our invoice“, „invoice“ (klein geschrieben), „€135.00“, „10 Dec 2026“.
            </template>
          </p>
          <UFormField :label="textLanguage === 'en' ? 'Standardtext (Englisch)' : 'Standardtext'" help="Gilt für alle Belege ohne eigenen Text.">
            <UTextarea v-model="form[generalField]" :rows="7" :maxlength="2000" autoresize class="w-full" />
          </UFormField>
          <!-- Optional own text per kind of document; empty uses the standard text above.
               Reminders are missing: their text is written from the overdue invoice. -->
          <fieldset class="space-y-3">
            <legend class="text-sm font-medium text-highlighted">
              Eigener Text je Beleg
            </legend>
            <p class="text-xs text-muted">
              Leer lassen, dann gilt der Standardtext. Zahlungserinnerungen und Mahnungen haben einen eigenen, festen Text.
            </p>
            <UFormField v-for="text in MAIL_TEXTS" :key="`${text.kind}-${textLanguage}`" :label="text.label" hint="optional">
              <UTextarea v-model="form[textLanguage === 'en' ? text.fieldEn : text.field]" :rows="3" :maxlength="2000" autoresize placeholder="Standardtext" class="w-full" />
            </UFormField>
          </fieldset>
        </div>
      </UCard>

      <UCard id="belege-agb" class="lg:col-span-2">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            AGB
          </h2>
        </template>
        <div class="space-y-3">
          <p class="text-xs text-muted">
            Gehen als eigene PDF mit jedem Angebot und jeder Auftragsbestätigung an den Kunden. Auf dem Dokument steht dann der Hinweis, dass sie gelten. Leer lassen, dann wird nichts angehängt.
            Eine Zeile, die mit „# “ beginnt, wird zur Überschrift. Bereits ausgestellte Dokumente behalten ihre Fassung.
          </p>
          <UFormField label="Text" :help="data.settings?.termsDate ? `Stand: ${day(data.settings.termsDate)} (wird beim Ändern automatisch gesetzt)` : undefined">
            <UTextarea v-model="form.termsText" :rows="12" :maxlength="15000" class="w-full" />
          </UFormField>
          <UButton v-if="data.settings?.termsText" color="neutral" variant="outline" icon="i-lucide-eye" :loading="fileBusy" @click="previewTerms">
            Vorschau (PDF)
          </UButton>
        </div>
      </UCard>

      <UCard id="belege-widerruf" class="lg:col-span-2">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Widerrufsbelehrung
          </h2>
        </template>
        <div class="space-y-3">
          <p class="text-xs text-muted">
            Geht automatisch mit jedem Angebot und jeder Auftragsbestätigung an Privatkunden, nicht an Firmen und Vereine. Der Text ist das amtliche Muster mit deinen Firmendaten und lässt sich deshalb nicht ändern.
            Auf der letzten Seite kann der Kunde verlangen, dass du schon vor Ablauf der 14 Tage anfängst.
            Ohne Angebot: Schick die PDF vor dem Auftrag per E-Mail mit. Beim Kunden zu Hause gibst du sie ihm vorher ausgedruckt.
          </p>
          <UButton v-if="data.settings" color="neutral" variant="outline" icon="i-lucide-eye" :loading="fileBusy" @click="openFile('/api/erp/sales/withdrawal')">
            Ansehen (PDF)
          </UButton>
        </div>
      </UCard>

      <div class="lg:col-span-2">
        <AutoSaveStatus v-if="data.settings" :auto="auto" />
        <UButton v-else type="submit" :loading="busy === 'save'">
          Speichern
        </UButton>
      </div>
    </form>

    <template v-if="view.tab === 'postfach'">
      <UCard id="postfach">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Postfach für Eingangsrechnungen
          </h2>
        </template>
        <form class="grid gap-3 sm:grid-cols-3" @submit.prevent="saveMailbox">
          <p class="text-xs text-muted sm:col-span-3">
            Das Cockpit ruft dieses Postfach alle 15 Minuten ab. E-Rechnungen werden sofort erfasst, andere PDFs und Fotos landen unter Eingangsrechnungen → „Aus dem Postfach“. Die E-Mails werden danach in den Ordner „Verarbeitet“ verschoben, nie gelöscht. Benutzer leer lassen schaltet den Abruf aus.
          </p>
          <UFormField label="Mailserver">
            <UInput v-model="mailboxForm.host" :maxlength="190" class="w-full" />
          </UFormField>
          <UFormField label="Benutzer (E-Mail-Adresse)">
            <UInput v-model="mailboxForm.user" type="email" :maxlength="190" placeholder="eingangsrechnung@…" class="w-full" />
          </UFormField>
          <UFormField label="Passwort" :hint="mailbox?.hasPassword ? 'gespeichert, leer lassen zum Behalten' : undefined">
            <UInput v-model="mailboxForm.password" type="password" autocomplete="new-password" class="w-full" />
          </UFormField>
          <div class="flex flex-wrap gap-2 sm:col-span-3">
            <UButton type="submit" :loading="busy === 'mailbox'" :disabled="!data.settings">
              Postfach speichern
            </UButton>
            <UButton v-if="mailbox?.user" color="neutral" variant="outline" icon="i-lucide-mail" :loading="busy === 'mailbox-fetch'" @click="fetchMailbox">
              Jetzt abrufen
            </UButton>
          </div>
        </form>
      </UCard>
    </template>

    <template v-if="view.tab === 'microsoft' && graph">
      <UCard id="microsoft365">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Microsoft 365
          </h2>
        </template>
        <div class="space-y-4">
          <p class="text-xs text-muted">
            Das Cockpit meldet sich mit einem eigenen Zertifikat bei Microsoft an (App-Registrierung in Entra, ohne Passwort). Damit holt es die Eingangsrechnungen aus dem Postfach und verschickt Rechnungen, Mahnungen, Angebote und Warnungen. Solange die Schalter aus sind, bleibt es bei IMAP und dem Mailserver auf dem Server.
          </p>
          <div>
            <p class="mb-2 text-sm font-medium">
              Zertifikat
            </p>
            <p v-if="graph.certificates.length === 0" class="text-sm text-muted">
              Noch keins. Erzeuge eins, lade es herunter und dann in der App-Registrierung unter „Zertifikate & Geheimnisse“ hoch.
            </p>
            <ul v-else class="divide-y divide-default">
              <li v-for="c in graph.certificates" :key="c.id" class="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div class="min-w-0">
                  <p class="truncate font-mono text-xs">
                    {{ c.thumbprint }}
                  </p>
                  <p class="text-xs text-muted">
                    gültig bis {{ day(c.notAfter.slice(0, 10)) }}<span v-if="c.lastUsedAt"> · zuletzt benutzt {{ day(c.lastUsedAt.slice(0, 10)) }}</span>
                  </p>
                </div>
                <div class="flex items-center gap-2">
                  <UBadge :color="CERT_STATUS[c.status].color" variant="subtle" :label="CERT_STATUS[c.status].label" />
                  <UButton :to="`/api/erp/graph/certificate/${c.id}`" external size="xs" color="neutral" variant="outline" icon="i-lucide-download">
                    .cer
                  </UButton>
                </div>
              </li>
            </ul>
            <p class="mt-2 text-xs text-muted">
              Das Cockpit erneuert das Zertifikat 30 Tage vor Ablauf selbst und entfernt das alte bei Microsoft. Ein neu erzeugtes Zertifikat wird aktiv, sobald die Anmeldung damit klappt.
            </p>
            <UButton class="mt-2" size="xs" color="neutral" variant="outline" icon="i-lucide-key-round" :loading="busy === 'graph-cert'" @click="createCertificate">
              Neues Zertifikat erzeugen
            </UButton>
          </div>
          <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="saveGraph">
            <UFormField label="Mandanten-ID (Verzeichnis-ID)">
              <UInput v-model="graphForm.tenantId" :maxlength="36" placeholder="00000000-0000-0000-0000-000000000000" class="w-full font-mono" />
            </UFormField>
            <UFormField label="Anwendungs-ID (Client-ID)">
              <UInput v-model="graphForm.clientId" :maxlength="36" class="w-full font-mono" />
            </UFormField>
            <UFormField label="Objekt-ID der App-Registrierung" help="Unter „App-Registrierungen“, nicht unter „Unternehmensanwendungen“. Nötig für die Erneuerung des Zertifikats.">
              <UInput v-model="graphForm.appObjectId" :maxlength="36" class="w-full font-mono" />
            </UFormField>
            <UFormField label="Postfach für Eingangsrechnungen">
              <UInput v-model="graphForm.mailbox" type="email" :maxlength="190" class="w-full" />
            </UFormField>
            <USwitch v-model="graphForm.fetchEnabled" label="Eingangsrechnungen über Microsoft 365 abrufen (statt IMAP)" class="sm:col-span-2" />
            <USwitch v-model="graphForm.sendEnabled" label="E-Mails über Microsoft 365 senden (statt über den Mailserver auf dem Server)" class="sm:col-span-2" />
            <p class="text-xs text-muted sm:col-span-2">
              Jeder Absender (z. B. rechnung@, noreply@) muss ein Postfach bei Microsoft sein, das die App benutzen darf.
            </p>
            <div class="flex flex-wrap gap-2 sm:col-span-2">
              <UButton type="submit" :loading="busy === 'graph'">
                Speichern
              </UButton>
              <UButton color="neutral" variant="outline" icon="i-lucide-plug" :loading="busy === 'graph-test'" @click="testGraph">
                Verbindung testen
              </UButton>
            </div>
          </form>
        </div>
      </UCard>
    </template>
    <!-- Users and roles; only super users get this page at all (shared/lib/access.ts). -->
    <UserAdmin v-if="view.tab === 'benutzer'" />
  </div>
</template>
