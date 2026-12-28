<script setup lang="ts">
import { APP_LOGO_TYPES, APP_OFFERS, APP_ORDER_STATUS, APP_PLATFORMS, type AppOrder, maintenanceText, MAX_REJECT_REASON } from '#shared/lib/appOrders'
import { euro } from '#shared/lib/erp'

// Orders of the club app from the website. An order does nothing by itself: "Annehmen" creates
// the customer, the invoice draft and the maintenance contract, after a look at what it will use.
useHead({ title: 'Bestellungen · Cockpit' })
interface Proposal { customerId: number | null, setupArticleId: number | null, maintenanceArticleId: number | null }
interface Page {
  orders: (AppOrder & { proposal: Proposal | null })[]
  customers: { id: number, name: string }[]
  articles: { id: number, name: string, intervalMonths: number | null }[]
}
const { data, refresh } = await useFetch<Page>('/api/erp/app-orders')
const { busy, run } = useAction()
const { time } = useFormat()

const NEW = 0
/** The order whose "Annehmen" form is open, with the choices in it. */
const openId = ref<number | null>(null)
const form = reactive({ customerId: NEW, setupArticleId: undefined as number | undefined, maintenanceArticleId: undefined as number | undefined })
const customerItems = computed(() => [{ value: NEW, label: 'Neuen Kunden anlegen' }, ...(data.value?.customers ?? []).map(c => ({ value: c.id, label: c.name }))])
const setupItems = computed(() => (data.value?.articles ?? []).filter(a => a.intervalMonths === null).map(a => ({ value: a.id, label: a.name })))
// Only maintenance articles with the rhythm the club chose (yearly ones if it wants none).
const maintenanceItems = (months: number | null) => (data.value?.articles ?? []).filter(a => a.intervalMonths === (months ?? 12)).map(a => ({ value: a.id, label: a.name }))

/** The order whose "Ablehnen" form is open, with the reason for the mail to the club. */
const rejectId = ref<number | null>(null)
const reason = ref('')
function openReject(id: number) {
  rejectId.value = id
  reason.value = ''
}

function open(order: Page['orders'][number]) {
  openId.value = order.id
  form.customerId = order.proposal?.customerId ?? NEW
  form.setupArticleId = order.proposal?.setupArticleId ?? undefined
  form.maintenanceArticleId = order.proposal?.maintenanceArticleId ?? undefined
}

async function refreshAll() {
  await Promise.all([refresh(), refreshNuxtData('nav-badges')])
}

async function accept(id: number) {
  const body = { customerId: form.customerId === NEW ? null : form.customerId, setupArticleId: form.setupArticleId, maintenanceArticleId: form.maintenanceArticleId }
  if (await run(`accept-${id}`, () => cockpitPost(`/api/erp/app-orders/${id}/accept`, body)) !== null) {
    openId.value = null
    await refreshAll()
  }
}
async function reject(id: number) {
  if (await run(`reject-${id}`, () => cockpitPost(`/api/erp/app-orders/${id}/reject`, { reason: reason.value })) !== null) {
    rejectId.value = null
    await refreshAll()
  }
}
async function remove(id: number) {
  if (await run(`delete-${id}`, () => cockpitSend('DELETE', `/api/erp/app-orders/${id}`)) !== null) await refreshAll()
}
/** How the variable KOMPANIE_ANGEBOT of the app's template repository names the offers. */
const OFFER_VALUES = { app: 'app', website: 'webseite', both: 'kombi' } as const
const COLOR = { open: 'warning', accepted: 'success', rejected: 'neutral' } as const
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>
      Bestellungen
    </PageTitle>
    <p class="max-w-2xl text-sm text-muted">
      Vereine bestellen auf unserer Webseite die Vereins-App, eine Vereins-Webseite oder beides. Beim Annehmen legt das ERP den Kunden, einen Rechnungsentwurf für die Einführung und das
      Wartungsabo an. Verschickt wird dabei nichts: Die Rechnung prüfst du und schreibst sie selbst fest. Beim Ablehnen bekommt der Verein immer eine E-Mail.
    </p>
    <UCard v-if="data.orders.length === 0">
      <p class="text-sm text-muted">
        Noch keine Bestellungen.
      </p>
    </UCard>
    <div class="grid gap-4 lg:grid-cols-2">
      <UCard v-for="o in data.orders" :key="o.id">
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h2 class="font-semibold text-highlighted break-words">
                {{ o.club }}
              </h2>
              <p class="text-xs text-muted">
                {{ time(o.createdAt) }}{{ o.termsVersion === null ? ' · nicht über die Webseite' : '' }}
              </p>
            </div>
            <UBadge :color="COLOR[o.status]" variant="subtle" :label="APP_ORDER_STATUS[o.status]" />
          </div>
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt class="text-muted">
              Angebot
            </dt>
            <dd class="font-medium">
              {{ APP_OFFERS[o.offer] }}
            </dd>
            <dt class="text-muted">
              Bestellt von
            </dt>
            <dd class="min-w-0 break-words">
              {{ o.firstName }} {{ o.lastName }}, {{ o.position }}
            </dd>
            <dt class="text-muted">
              Kontakt
            </dt>
            <dd class="min-w-0 break-words">
              <a :href="`mailto:${o.email}`" class="text-primary hover:underline">{{ o.email }}</a><span v-if="o.phone"><br>{{ o.phone }}</span>
            </dd>
            <dt class="text-muted">
              Anschrift
            </dt>
            <dd class="min-w-0 break-words">
              {{ o.street }}, {{ o.postcode }} {{ o.city }}
            </dd>
            <dt class="text-muted">
              Läuft auf
            </dt>
            <dd>
              {{ APP_PLATFORMS[o.platform] }}
              <span v-if="o.offer !== 'app' && o.platform === 'wordpress'" class="block text-xs text-muted">Die Webseite läuft nicht in WordPress: Sie ersetzt die bisherige oder braucht eine andere Adresse. Bitte mit dem Verein klären.</span>
            </dd>
            <dt class="text-muted">
              Einführung
            </dt>
            <dd class="tabular-nums">
              {{ euro(o.setupCents) }}
            </dd>
            <dt class="text-muted">
              Wartung
            </dt>
            <dd class="tabular-nums">
              {{ maintenanceText(o) }}
            </dd>
            <dt class="text-muted">
              Farben
            </dt>
            <dd class="flex flex-wrap gap-x-4 gap-y-1">
              <span v-if="o.mainColor === null">noch offen</span>
              <!-- An SVG square, because the CSP allows no style attributes in the served page. -->
              <span v-for="c in [o.mainColor, o.accentColor].filter(x => x !== null)" :key="c" class="inline-flex items-center gap-1.5">
                <svg viewBox="0 0 16 16" class="size-4 rounded border border-default" aria-hidden="true"><rect width="16" height="16" :fill="c" /></svg>{{ c }}
              </span>
            </dd>
            <dt class="text-muted">
              Logo
            </dt>
            <dd>
              <span v-if="o.logoType === null">noch offen</span>
              <a v-else :href="`/api/erp/app-orders/${o.id}/logo`" download class="inline-flex items-center gap-2 text-primary hover:underline">
                <img :src="`/api/erp/app-orders/${o.id}/logo`" :alt="`Logo von ${o.club}`" class="h-16 max-w-40 rounded border border-default bg-white object-contain p-1">
                {{ (APP_LOGO_TYPES[o.logoType] ?? '').toUpperCase() }} herunterladen
              </a>
            </dd>
          </dl>
          <p v-if="o.note" class="whitespace-pre-line break-words rounded-lg bg-elevated/50 p-3 text-sm">
            {{ o.note }}
          </p>

          <form v-if="o.status === 'open' && openId === o.id" class="space-y-3 border-t border-default pt-3" @submit.prevent="accept(o.id)">
            <UFormField label="Kunde" :help="o.proposal?.customerId ? 'Vorschlag: gleicher Name oder gleiche E-Mail-Adresse. Bitte prüfen.' : undefined">
              <USelectMenu v-model="form.customerId" value-key="value" :items="customerItems" class="w-full" />
            </UFormField>
            <UFormField label="Artikel für die Einführung" required>
              <USelect v-model="form.setupArticleId" :items="setupItems" placeholder="Bitte wählen" class="w-full" />
            </UFormField>
            <UFormField label="Artikel für die Wartung" required>
              <USelect v-model="form.maintenanceArticleId" :items="maintenanceItems(o.maintenanceMonths)" placeholder="Bitte wählen" class="w-full" />
            </UFormField>
            <p class="text-xs text-muted">
              Es gelten die Preise der Bestellung, auch wenn der Artikel inzwischen etwas anderes kostet.
              {{ o.maintenanceMonths === null
                ? 'Der Verein möchte nach dem ersten Jahr keine Wartung: Das Abo verlängert sich nicht und erzeugt keine Rechnungen. Der Artikel zählt nur, falls du die Verlängerung später einschaltest.'
                : 'Die erste Wartungsrechnung ist in einem Jahr fällig.' }}
            </p>
            <div class="flex flex-wrap gap-2">
              <UButton type="submit" :loading="busy === `accept-${o.id}`" :disabled="form.setupArticleId === undefined || form.maintenanceArticleId === undefined">
                Annehmen und anlegen
              </UButton>
              <UButton color="neutral" variant="ghost" @click="openId = null">
                Abbrechen
              </UButton>
            </div>
          </form>
          <form v-else-if="o.status === 'open' && rejectId === o.id" class="space-y-3 border-t border-default pt-3" @submit.prevent="reject(o.id)">
            <p class="text-sm break-words">
              Der Verein bekommt eine Absage per E-Mail an {{ o.email }}. Darin steht, dass kein Vertrag zustande gekommen ist und keine Kosten entstehen.
            </p>
            <UFormField label="Begründung (optional)" :help="o.language === 'en' ? 'Steht so in der E-Mail. Der Verein hat auf Englisch bestellt, schreib sie also bitte auf Englisch.' : 'Steht so in der E-Mail.'">
              <UTextarea v-model="reason" :maxlength="MAX_REJECT_REASON" :rows="3" autoresize class="w-full" />
            </UFormField>
            <div class="flex flex-wrap gap-2">
              <UButton type="submit" color="error" :loading="busy === `reject-${o.id}`">
                Ablehnen und E-Mail senden
              </UButton>
              <UButton color="neutral" variant="ghost" @click="rejectId = null">
                Abbrechen
              </UButton>
            </div>
          </form>
          <div v-else-if="o.status === 'open'" class="flex flex-wrap gap-2 border-t border-default pt-3">
            <UButton icon="i-lucide-check" @click="open(o)">
              Annehmen
            </UButton>
            <UButton color="neutral" variant="outline" @click="openReject(o.id)">
              Ablehnen
            </UButton>
          </div>
          <div v-else-if="o.status === 'accepted'" class="space-y-2 border-t border-default pt-3">
            <div class="flex flex-wrap gap-2">
              <UButton v-if="o.invoiceId !== null" :to="`/erp/invoice?id=${o.invoiceId}`" size="sm" color="neutral" variant="outline" icon="i-lucide-receipt-text" label="Rechnung" />
              <UButton v-if="o.customerId !== null" :to="`/erp/customer?id=${o.customerId}`" size="sm" color="neutral" variant="outline" icon="i-lucide-users" label="Kunde" />
              <UButton v-if="o.subscriptionId !== null" :to="`/erp/subscriptions?edit=${o.subscriptionId}`" size="sm" color="neutral" variant="outline" icon="i-lucide-repeat" label="Wartungsabo" />
            </div>
            <p class="text-xs text-muted">
              Sobald das Repository der App angelegt ist, wähle es im Wartungsabo als Projekt. Erst dann steht die App in der Wartungsliste.
              Trag dort im Kern-Repo auch das Angebot in die Variable KOMPANIE_ANGEBOT ein: Name des Repositorys und <strong>{{ OFFER_VALUES[o.offer] }}</strong>.
            </p>
          </div>
          <div v-else class="border-t border-default pt-3">
            <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === `delete-${o.id}`" @click="remove(o.id)">
              Endgültig löschen
            </UButton>
          </div>
        </div>
      </UCard>
    </div>
  </div>
</template>
