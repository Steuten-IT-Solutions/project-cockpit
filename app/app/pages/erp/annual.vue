<script setup lang="ts">
import { euro } from '#shared/lib/erp'
import { EUER_ENTRY_LINES, EUER_FORM_YEAR, EUER_INVOICE_LINES, EUER_LINES, type EuerItem, type EuerLine, type EuerResult, type EuerRow } from '#shared/lib/euer'

// The annual profit statement (EÜR) sorted into the lines of the official form. The computing is
// in shared/lib/euer.ts; here one checks the lines, moves an invoice to another one, says who paid
// older invoices and adds what the ERP cannot know (money between the accounts, home office).
useHead({ title: 'Jahresabschluss · Cockpit' })

interface Unknown { id: number, supplierName: string, number: string, description: string | null, kind: string, paidOn: string, paidCents: number }
interface Answer { euer: { year: number, result: EuerResult | null, unknownAccounts: Unknown[], hints: string[] }, currentYear: number }

const route = useRoute()
const year = ref<number | null>(Number(route.query.year) || null)
const { data, refresh: load, error } = await useFetch<Answer>('/api/erp/euer', { query: computed(() => (year.value === null ? {} : { year: year.value })) })
// The yearly returns below are computed from the same data, so they are loaded again too.
const refresh = () => Promise.all([load(), refreshNuxtData('annual-returns')])
const { busy, run } = useAction()
const yearItems = computed(() => Array.from({ length: 4 }, (_, i) => (data.value?.currentYear ?? new Date().getFullYear()) - i))
const selectedYear = computed({
  get: () => data.value?.euer.year ?? data.value?.currentYear ?? new Date().getFullYear(),
  set: (v: number) => { year.value = v },
})

const sections = computed(() => {
  const rows = data.value?.euer.result?.rows ?? []
  const pick = (section: EuerRow['section']) => rows.filter(r => r.section === section)
  return [
    { title: 'Einnahmen', rows: pick('income'), sum: data.value?.euer.result?.incomeCents ?? null },
    { title: 'Ausgaben', rows: pick('expense'), sum: data.value?.euer.result?.expenseCents ?? null },
    { title: 'Entnahmen und Einlagen', rows: pick('private'), sum: null },
  ]
})

// Moving an invoice to another line; only the expense lines hold invoices to move.
const lineItems = EUER_INVOICE_LINES.map(k => ({ value: k, label: `Zeile ${EUER_LINES[k].line2026}: ${EUER_LINES[k].label}` }))
const invoiceId = (item: EuerItem) => /^\/erp\/incoming-invoice\?id=(\d+)$/.exec(item.to ?? '')?.[1] ?? null
async function move(item: EuerItem, line: EuerLine) {
  if (await run(`move-${invoiceId(item)}`, () => cockpitSend('PUT', `/api/erp/euer/invoices/${invoiceId(item)}`, { line })) !== null) await refresh()
}

const entryItems = EUER_ENTRY_LINES.map(k => ({ value: k, label: `Zeile ${EUER_LINES[k].line2026}: ${EUER_LINES[k].label}` }))
const form = reactive<{ line: EuerLine, label: string, amount: string }>({ line: 'withdrawals', label: '', amount: '' })
async function add() {
  if (await run('add', () => cockpitPost('/api/erp/euer/entries', { ...form, year: selectedYear.value })) === null) return
  form.label = ''
  form.amount = ''
  await refresh()
}
async function remove(id: number) {
  if (await run(`remove-${id}`, () => cockpitSend('DELETE', `/api/erp/euer/entries/${id}`)) !== null) await refresh()
}
</script>

<template>
  <UAlert v-if="error" color="error" variant="subtle" :title="errorMessage(error)" />
  <div v-else-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Jahresabschluss {{ data.euer.year }}
      </PageTitle>
      <USelect v-model="selectedYear" :items="yearItems" class="w-28" aria-label="Jahr" />
    </div>
    <p class="max-w-3xl text-sm text-muted">
      Die Einnahmenüberschussrechnung (EÜR) zählt, was im Jahr wirklich gezahlt wurde, sortiert nach den Zeilen der Anlage EÜR.
      Als Kleinunternehmer zählen deine Ausgaben brutto.
      <template v-if="data.euer.year !== EUER_FORM_YEAR">
        Die Zeilennummern stammen aus dem Formular {{ EUER_FORM_YEAR }} und können für {{ data.euer.year }} abweichen.
      </template>
    </p>

    <div v-if="data.euer.result" class="grid gap-4 sm:grid-cols-3">
      <UCard v-for="c in [['Einnahmen', data.euer.result.incomeCents], ['Ausgaben', data.euer.result.expenseCents], [data.euer.result.profitCents < 0 ? 'Verlust' : 'Gewinn', data.euer.result.profitCents]] as const" :key="c[0]">
        <p class="text-sm text-muted">
          {{ c[0] }}
        </p>
        <p class="text-2xl font-semibold text-highlighted">
          {{ euro(c[1]) }}
        </p>
      </UCard>
    </div>
    <UAlert v-for="h in data.euer.hints" :key="h" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="h" />

    <UCard v-if="data.euer.unknownAccounts.length > 0">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Wer hat bezahlt?
        </h2>
      </template>
      <p class="mb-3 text-sm text-muted">
        Bei diesen Rechnungen ist nicht eingetragen, von welchem Konto du sie bezahlt hast. Privat bezahlte zählen als Einlage, Erstattungen aufs Privatkonto als Entnahme. Der Gewinn ändert sich dadurch nicht.
      </p>
      <ErpPaidFromBulk :invoices="data.euer.unknownAccounts" @saved="refresh" />
    </UCard>

    <template v-if="data.euer.result">
      <UCard v-for="s in sections" :key="s.title">
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              {{ s.title }}
            </h2>
            <strong v-if="s.sum !== null" class="tabular-nums">{{ euro(s.sum) }}</strong>
          </div>
        </template>
        <p v-if="s.rows.length === 0" class="text-sm text-muted">
          Keine.
        </p>
        <details v-for="r in s.rows" :key="r.key" class="group border-t border-default text-sm first:border-t-0">
          <summary class="flex cursor-pointer items-center justify-between gap-2 py-2">
            <span class="flex min-w-0 items-center gap-2">
              <UIcon name="i-lucide-chevron-right" class="size-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
              <span><span class="text-muted">Zeile {{ r.line }}</span> {{ r.label }}</span>
            </span>
            <strong class="shrink-0 tabular-nums">{{ euro(r.cents) }}</strong>
          </summary>
          <p v-if="r.items.length === 0" class="pb-2 text-muted">
            Nichts erfasst.
          </p>
          <ul class="divide-y divide-default pb-2 pl-3">
            <li v-for="(item, k) in r.items" :key="k" class="flex flex-wrap items-center justify-between gap-2 py-1">
              <NuxtLink v-if="item.to" :to="item.to" class="min-w-0 text-primary hover:underline">
                {{ item.label }}
                <span v-if="item.detail" class="block text-default">{{ item.detail }}</span>
              </NuxtLink>
              <span v-else class="min-w-0">{{ item.label }}</span>
              <span class="flex items-center gap-2">
                <USelect
v-if="r.section === 'expense' && invoiceId(item)" :model-value="r.key" :items="lineItems" size="xs" class="w-44" aria-label="Zeile der Anlage EÜR"
                  :loading="busy === `move-${invoiceId(item)}`" @update:model-value="move(item, $event as EuerLine)" />
                <span class="tabular-nums">{{ euro(item.cents) }}</span>
                <UButton
v-if="item.entryId !== null" size="xs" color="neutral" variant="ghost" icon="i-lucide-trash-2" :aria-label="`${item.label} entfernen`"
                  :loading="busy === `remove-${item.entryId}`" @click="remove(item.entryId)" />
              </span>
            </li>
          </ul>
        </details>
      </UCard>

      <UCard class="max-w-3xl">
        <template #header>
          <h2 class="font-semibold text-highlighted">
            Betrag ergänzen
          </h2>
        </template>
        <p class="mb-3 text-sm text-muted">
          Für alles, wozu es im ERP keine Rechnung gibt: Überweisungen zwischen Geschäfts- und Privatkonto (Entnahme oder Einlage), die Tagespauschale fürs Homeoffice
          (6 € je Tag und höchstens 1.260 € im Jahr, beides zusammen mit deiner Anstellung) oder Bankgebühren. Ein Minus vor dem Betrag zieht ihn ab.
        </p>
        <form class="space-y-3" @submit.prevent="add">
          <UFormField label="Zeile">
            <USelect v-model="form.line" :items="entryItems" class="w-full" />
          </UFormField>
          <div class="grid gap-3 sm:grid-cols-[1fr_10rem]">
            <UFormField label="Bezeichnung">
              <UInput v-model="form.label" :maxlength="150" placeholder="z. B. Überweisung aufs Privatkonto 12.03." class="w-full" />
            </UFormField>
            <UFormField label="Betrag (€)">
              <UInput v-model="form.amount" inputmode="text" placeholder="120,00" class="w-full" />
            </UFormField>
          </div>
          <UButton type="submit" icon="i-lucide-plus" :loading="busy === 'add'">
            Ergänzen
          </UButton>
        </form>
      </UCard>
    </template>

    <AnnualReturns :year="data.euer.year" :profit-cents="data.euer.result?.profitCents ?? null" />
  </div>
</template>
