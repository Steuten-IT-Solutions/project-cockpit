<script setup lang="ts">
import { day, euro, today, UNITS } from '#shared/lib/erp'
import { effectivePrice, priceFor } from '#shared/lib/prices'
import { articlePrice } from '#shared/lib/signatures'
import type { CatalogItem, SignatureSummary } from '#shared/types/erp'

// Signatures on site: the list, and the form for one without a quote (an order on site or only the
// terms). Signing itself is pages/erp/sign.vue. ?customer= comes from the customer's page.
interface Page {
  signatures: SignatureSummary[]
  customers: { id: number, name: string, kind: string, categoryId: number | null }[]
  catalog: CatalogItem[]
  termsDate: string | null
}
useHead({ title: 'Unterschriften · Cockpit' })
const route = useRoute()
const { data, refresh } = await useFetch<Page>('/api/erp/signatures')
const { busy, run } = useAction()
const { open: openFile, busy: fileBusy } = useOpenFile()
const { time } = useFormat()

const ALL = 'all'
const form = reactive({ customerId: typeof route.query.customer === 'string' ? route.query.customer : '', kind: 'job' as 'job' | 'terms', subject: '', price: '', article: '' })
const filter = ref(form.customerId === '' ? ALL : form.customerId)
const customerItems = computed(() => (data.value?.customers ?? []).map(c => ({ value: String(c.id), label: c.name })))
const customer = computed(() => data.value?.customers.find(c => String(c.id) === form.customerId) ?? null)
const list = computed(() => (data.value?.signatures ?? []).filter(s => filter.value === ALL || String(s.customerId) === filter.value))
/** The customer's agreement to the current terms for future orders, if there is one. */
const agreed = computed(() => data.value?.signatures.find(s => String(s.customerId) === form.customerId && s.signedAt !== null && s.termsFuture && s.termsDate === data.value?.termsDate) ?? null)

const articleItems = computed(() => (data.value?.catalog ?? []).map(a => ({ value: String(a.id), label: a.name })))
function takeArticle(value: unknown) {
  const a = data.value?.catalog.find(c => String(c.id) === String(value))
  if (a === undefined) return
  const price = effectivePrice(a, a.prices ?? [], priceFor(form.customerId, data.value?.customers ?? []), today('Europe/Berlin'))
  const line = articlePrice({ ...a, unitPriceCents: price.unitPriceCents }, UNITS[a.unit] ?? a.unit, euro, customer.value?.kind === 'private')
  form.price = [form.price.trim(), line].filter(v => v !== '').join('\n')
  if (form.subject.trim() === '') form.subject = a.name
  // Ready for the next article.
  nextTick(() => { form.article = '' })
}

async function create() {
  const result = await run('create', () => cockpitPost<{ id: number }>('/api/erp/signatures', { customerId: form.customerId, kind: form.kind, subject: form.subject, price: form.price }))
  if (result !== null) await navigateTo(`/erp/sign?id=${result.id}`)
}
async function remove(s: SignatureSummary) {
  if (await run(`delete-${s.id}`, () => cockpitSend('DELETE', `/api/erp/signatures/${s.id}`)) !== null) await refresh()
}
const label = (s: SignatureSummary) => (s.documentNumber ?? (s.kind === 'job' ? 'Auftrag vor Ort' : 'AGB für künftige Aufträge'))
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>Unterschriften</PageTitle>
    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Vor Ort unterschreiben lassen
        </h2>
      </template>
      <form class="space-y-4" @submit.prevent="create">
        <div class="grid gap-3 md:grid-cols-2">
          <UFormField label="Kunde" required>
            <USelect v-model="form.customerId" :items="customerItems" placeholder="Kunde wählen" class="w-full" />
          </UFormField>
          <UFormField label="Was wird unterschrieben?">
            <USelect v-model="form.kind" :items="[{ value: 'job', label: 'Auftrag ohne Angebot' }, { value: 'terms', label: 'Nur AGB für künftige Aufträge' }]" class="w-full" />
          </UFormField>
        </div>
        <UAlert v-if="agreed" color="success" variant="subtle" icon="i-lucide-circle-check" :title="`Die AGB (Stand: ${day(agreed.termsDate)}) sind mit diesem Kunden seit ${time(agreed.signedAt)} für künftige Aufträge vereinbart.`" />
        <template v-if="form.kind === 'job'">
          <UFormField label="Leistung" required>
            <UTextarea v-model="form.subject" :rows="3" :maxlength="2000" autoresize placeholder="z. B. Neuen Laptop einrichten, Daten vom alten Gerät übernehmen" class="w-full" />
          </UFormField>
          <UFormField label="Preis" required help="Der Endpreis oder wie er berechnet wird. „Artikel übernehmen“ trägt den Preis für diesen Kunden ein.">
            <UTextarea v-model="form.price" :rows="2" :maxlength="500" autoresize class="w-full" />
          </UFormField>
          <div v-if="articleItems.length > 0">
            <USelect v-model="form.article" :items="articleItems" placeholder="Artikel übernehmen …" aria-label="Artikel übernehmen" class="w-full md:w-80" @update:model-value="takeArticle" />
          </div>
        </template>
        <p v-if="customer?.kind === 'private' && form.kind === 'job'" class="text-xs text-muted">
          Privatkunden bekommen die Unterlagen vor der Unterschrift: mit ihrem Einverständnis per E-Mail, sonst ausgedruckt. Die Widerrufsbelehrung ist bei jedem neuen Auftrag nötig.
        </p>
        <UButton type="submit" icon="i-lucide-signature" :disabled="form.customerId === ''" :loading="busy === 'create'">
          Weiter zur Unterschrift
        </UButton>
        <p class="text-xs text-muted">
          Ein ausgestelltes Angebot oder einen Auftrag lässt du direkt auf seiner Seite unterschreiben.
        </p>
      </form>
    </UCard>

    <USelect v-if="data.signatures.length > 0" v-model="filter" :items="[{ value: ALL, label: 'Alle Kunden' }, ...customerItems]" aria-label="Nach Kunde filtern" class="w-full sm:w-72" />
    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Noch keine Unterschriften.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="s in list" :key="s.id" class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <div class="min-w-0">
            <p><strong class="text-highlighted">{{ label(s) }}</strong> · {{ s.customerName }}</p>
            <p v-if="s.signedAt" class="text-xs text-muted">
              {{ s.signerName }}, {{ time(s.signedAt) }}<span v-if="s.termsFuture"> · AGB auch für künftige Aufträge</span><span v-if="s.withdrawal"> · {{ s.earlyStart ? 'Beginn sofort erlaubt' : 'Beginn erst nach der Widerrufsfrist' }}</span>
            </p>
            <p v-else class="text-xs text-warning">
              Noch nicht unterschrieben
            </p>
          </div>
          <div class="flex gap-1">
            <UButton v-if="s.signedAt" size="sm" color="neutral" variant="outline" icon="i-lucide-file-check" :loading="fileBusy" @click="openFile(`/api/erp/signatures/${s.id}/file?part=signed`)">
              PDF
            </UButton>
            <UButton v-if="s.signedAt" size="sm" color="neutral" variant="ghost" icon="i-lucide-send" :to="`/erp/sign?id=${s.id}`" aria-label="Kopie senden" />
            <template v-else>
              <UButton size="sm" icon="i-lucide-signature" :to="`/erp/sign?id=${s.id}`">
                Unterschreiben
              </UButton>
              <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" aria-label="Verwerfen" :loading="busy === `delete-${s.id}`" @click="remove(s)" />
            </template>
          </div>
        </li>
      </ul>
    </UCard>
  </div>
</template>
