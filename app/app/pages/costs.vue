<script setup lang="ts">
import { type Charge, CHARGE_CATEGORIES, chargeSummary, moneyList } from '#shared/lib/costs'
import { day as dateText, euro, INCOMING_CATEGORIES } from '#shared/lib/erp'
import { type ExpenseSummary, RECURRING_INTERVALS, type RecurringCost } from '#shared/lib/expenses'

// Costs from the incoming invoices: nothing is entered here any more. The page sums a
// year's invoices (by month, category, supplier and project), lists the costs that come
// back regularly (recognized from the invoice dates, shared/lib/expenses.ts), and shows
// the Vercel charges of the running month, which have no invoice yet.

useHead({ title: 'Kosten · Cockpit' })

interface CostsPage {
  year: number
  currentYear: number
  today: string
  smallBusiness: boolean
  summary: ExpenseSummary
  recurring: RecurringCost[]
  vercelConfigured: boolean
  billing: { periodFrom: string | null, periodTo: string | null, syncedAt: string | null, error: string | null, errorAt: string | null } | null
  charges: Charge[]
}

const { time } = useFormat()
const year = ref<number | null>(null)
const { data } = await useFetch<CostsPage>('/api/costs', { query: computed(() => (year.value === null ? {} : { year: year.value })) })
const yearItems = computed(() => {
  const current = data.value?.currentYear ?? new Date().getFullYear()
  return Array.from({ length: 6 }, (_, i) => current - i)
})
const selectedYear = computed({
  get: () => data.value?.year ?? data.value?.currentYear ?? new Date().getFullYear(),
  set: (v: number) => { year.value = v },
})
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const charges = computed(() => chargeSummary(data.value?.charges ?? []))
const monthly = computed(() => (data.value?.recurring ?? []).reduce((sum, c) => sum + c.monthlyCents, 0))
const missing = computed(() => (data.value?.recurring ?? []).filter(c => c.missing))
// In the running year the months so far; a past year has all twelve.
const shownMonths = computed(() => {
  if (!data.value) return []
  const last = data.value.year === data.value.currentYear ? Number(data.value.today.slice(5, 7)) : 12
  return data.value.summary.months.slice(0, last).map((cents, i) => ({ name: MONTHS[i]!, cents }))
})
const basis = computed(() => (data.value?.smallBusiness ?? true ? 'brutto' : 'netto'))

/** '2026-11-01' → '01.11.2026'; with `before`, the day before (Vercel's period end is exclusive). */
function day(value: string | null, before = false): string {
  if (value === null) return ''
  const d = new Date(`${value}T00:00:00Z`)
  if (before) d.setUTCDate(d.getUTCDate() - 1)
  return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`
}
</script>

<template>
  <div v-if="data" class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Kosten {{ data.year }}
      </PageTitle>
      <USelect v-model="selectedYear" :items="yearItems" class="w-28" aria-label="Jahr" />
    </div>

    <div class="grid gap-4 sm:grid-cols-3">
      <UCard>
        <p class="text-sm text-muted">
          Kosten {{ data.year }} ({{ basis }})
        </p>
        <p class="text-2xl font-semibold text-highlighted">
          {{ euro(data.summary.total) }}
        </p>
      </UCard>
      <UCard>
        <p class="text-sm text-muted">
          Laufende Kosten pro Monat (geschätzt)
        </p>
        <p class="text-2xl font-semibold text-highlighted">
          {{ euro(monthly) }}
        </p>
        <p class="mt-1 text-xs text-muted">
          {{ euro(monthly * 12) }} pro Jahr
        </p>
      </UCard>
      <UCard>
        <p class="text-sm text-muted">
          Erwartete Rechnungen, die fehlen
        </p>
        <p class="text-2xl font-semibold" :class="missing.length > 0 ? 'text-error' : 'text-highlighted'">
          {{ missing.length }}
        </p>
        <p v-if="missing.length > 0" class="mt-1 text-xs text-muted">
          {{ missing.map(c => c.supplierName).join(', ') }}
        </p>
      </UCard>
    </div>
    <ErpPendingEuro :list="data.summary.pending" />
    <p class="text-xs text-muted">
      Alle Kosten kommen aus den <NuxtLink to="/erp/incoming" class="text-primary hover:underline">Eingangsrechnungen</NuxtLink>, gezählt nach Rechnungsdatum.
      <template v-if="data.smallBusiness">
        Als Kleinunternehmer kannst du keine Vorsteuer abziehen, deshalb zählt der Bruttobetrag.
      </template>
      Weicht die Abbuchung von der Rechnung ab, zählt die Abbuchung. Gutschriften ziehen ab.
    </p>

    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Wiederkehrende Kosten
        </h2>
      </template>
      <p v-if="data.recurring.length === 0" class="text-sm text-muted">
        Noch keine erkannt. Ein Lieferant gilt als wiederkehrend, sobald mindestens zwei Rechnungen im gleichen Abstand da sind (monatlich, vierteljährlich, halbjährlich oder jährlich).
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="c in data.recurring" :key="c.supplierId" class="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
          <div>
            <NuxtLink :to="`/erp/supplier?id=${c.supplierId}`" class="font-semibold hover:underline">
              {{ c.supplierName }}
            </NuxtLink>
            <span class="ml-1 text-muted">{{ euro(c.amountCents) }} {{ RECURRING_INTERVALS[c.intervalMonths] }}</span>
            <p class="text-xs text-muted">
              {{ [INCOMING_CATEGORIES[c.category] ?? c.category, c.projects.length > 0 ? c.projects.map(p => p.name).join(', ') : null, `letzte Rechnung ${dateText(c.lastDate)}`].filter(v => v !== null).join(' · ') }}
            </p>
            <p class="text-xs" :class="c.missing ? 'text-error' : 'text-muted'">
              {{ c.missing ? `Rechnung fehlt, erwartet um den ${dateText(c.nextDate)}` : `nächste um den ${dateText(c.nextDate)}` }}
            </p>
          </div>
          <span class="whitespace-nowrap">ca. {{ euro(c.monthlyCents) }} / Monat</span>
        </li>
      </ul>
      <p class="mt-3 text-xs text-muted">
        Erkannt aus den Rechnungsdaten der letzten zwei Jahre; der Betrag ist der Durchschnitt der letzten Rechnungen. Rechnungen, die unregelmäßig kommen (z. B. aufgeladenes Guthaben), zählen nicht dazu.
      </p>
    </UCard>

    <div class="grid gap-4 lg:grid-cols-2">
      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Nach Monat
          </h2>
        </template>
        <ul class="divide-y divide-default text-sm">
          <li v-for="m in shownMonths" :key="m.name" class="flex justify-between py-1">
            <span>{{ m.name }}</span><span>{{ euro(m.cents) }}</span>
          </li>
        </ul>
      </UCard>
      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Nach Kategorie
          </h2>
        </template>
        <p v-if="data.summary.byCategory.length === 0" class="text-sm text-muted">
          Keine Eingangsrechnungen.
        </p>
        <ul class="divide-y divide-default text-sm">
          <li v-for="c in data.summary.byCategory" :key="c.key" class="flex justify-between gap-2 py-1">
            <span>{{ c.label }}</span><span>{{ euro(c.cents) }}</span>
          </li>
        </ul>
      </UCard>
      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Nach Lieferant
          </h2>
        </template>
        <p v-if="data.summary.bySupplier.length === 0" class="text-sm text-muted">
          Keine Eingangsrechnungen.
        </p>
        <ul class="divide-y divide-default text-sm">
          <li v-for="s in data.summary.bySupplier" :key="s.key" class="flex justify-between gap-2 py-1">
            <NuxtLink :to="`/erp/supplier?id=${s.key}`" class="hover:underline">{{ s.label }}</NuxtLink><span>{{ euro(s.cents) }}</span>
          </li>
        </ul>
      </UCard>
      <UCard>
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Nach Projekt
          </h2>
        </template>
        <p v-if="data.summary.byProject.length === 0" class="text-sm text-muted">
          Keine Eingangsrechnungen.
        </p>
        <ul class="divide-y divide-default text-sm">
          <li v-for="p in data.summary.byProject" :key="p.key" class="flex justify-between gap-2 py-1">
            <NuxtLink v-if="p.key !== ''" :to="`/project?id=${p.key}`" class="hover:underline">{{ p.label }}</NuxtLink>
            <span v-else>{{ p.label }}</span>
            <span>{{ euro(p.cents) }}</span>
          </li>
        </ul>
        <p class="mt-2 text-xs text-muted">
          Rechnungen, die auf mehrere Projekte verteilt sind, zählen mit ihrem Anteil.
        </p>
      </UCard>
    </div>

    <template v-if="data.vercelConfigured">
      <h2 class="text-lg font-semibold text-highlighted">
        Vercel im laufenden Monat
      </h2>
      <p class="-mt-4 text-xs text-muted">
        Vorschau aus der Abrechnungs-API, solange die Rechnung noch nicht da ist. Gezählt wird erst die Eingangsrechnung.
      </p>
      <UCard>
        <p v-if="data.billing === null" class="text-sm text-muted">
          Noch kein Abruf. Die Kosten erscheinen nach dem nächsten Lauf der Hintergrundjobs.
        </p>
        <template v-else>
          <p v-if="data.billing.error !== null" class="mb-2 text-sm text-error">
            Letzter Abruf fehlgeschlagen ({{ time(data.billing.errorAt) }}): {{ data.billing.error }}
          </p>
          <p v-if="data.billing.syncedAt === null" class="text-sm text-muted">
            Noch keine Daten von Vercel.
          </p>
          <template v-else>
            <p class="text-sm text-muted">
              Zeitraum {{ day(data.billing.periodFrom) }} – {{ day(data.billing.periodTo, true) }} (UTC) · Stand {{ time(data.billing.syncedAt) }}
            </p>
            <dl class="mt-3 space-y-1 text-sm">
              <div>
                <dt class="text-muted">
                  Summe
                </dt>
                <dd><strong>{{ Object.keys(charges.total).length === 0 ? 'keine Posten' : moneyList(charges.total) }}</strong></dd>
              </div>
              <div v-for="[category, amounts] in charges.byCategory" :key="category">
                <dt class="text-muted">
                  {{ CHARGE_CATEGORIES[category] ?? category }}
                </dt>
                <dd>{{ moneyList(amounts) }}</dd>
              </div>
            </dl>
            <p class="mt-2 text-xs text-muted">
              Summen der Posten, die Vercel über die Abrechnungs-API meldet (BilledCost). Maßgeblich bleibt die Rechnung im Vercel-Dashboard.
            </p>
            <div class="mt-4 grid gap-4 md:grid-cols-2">
              <div v-if="charges.byService.length > 0">
                <h3 class="mb-1 font-medium text-highlighted">
                  Nach Dienst
                </h3>
                <ul class="divide-y divide-default text-sm">
                  <li v-for="[service, amounts] in charges.byService" :key="service" class="flex justify-between gap-4 py-1">
                    <span>{{ service }}</span><span>{{ moneyList(amounts) }}</span>
                  </li>
                </ul>
              </div>
              <div v-if="charges.byProject.length > 0">
                <h3 class="mb-1 font-medium text-highlighted">
                  Nach Projekt
                </h3>
                <ul class="divide-y divide-default text-sm">
                  <li v-for="[name, amounts] in charges.byProject" :key="name" class="flex justify-between gap-4 py-1">
                    <span>{{ name }}</span><span>{{ moneyList(amounts) }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </template>
        </template>
      </UCard>
    </template>
  </div>
</template>
