<script setup lang="ts">
import { type AnnualState, vatOutcome } from '#shared/lib/annual'
import { day, euro } from '#shared/lib/erp'

// The yearly returns over ELSTER on the page "Jahresabschluss": the VAT return and the Anlage EÜR.
// The income tax return is made elsewhere; the page names the profit to type in there.

const props = defineProps<{ year: number, profitCents: number | null }>()
// The numbers on the page can change (an entry by hand, an account filled in); the page then loads
// this again by its key.
const { data, refresh, error } = await useFetch<AnnualState>('/api/erp/annual', { key: 'annual-returns', query: computed(() => ({ year: props.year })) })

const { busy, run } = useAction()
const form = reactive({ businessType: '', businessStartedOn: '' })
watch(data, (d) => {
  form.businessType = d?.businessType ?? ''
  form.businessStartedOn = d?.businessStartedOn ?? ''
}, { immediate: true })
async function save() {
  if (await run('business', () => cockpitSend('PUT', '/api/erp/annual', { ...form })) !== null) await refresh()
}

/** The filled lines of the VAT return, named as on the form. */
const vatLines = computed(() => {
  const f = data.value?.vat.fields
  if (!f) return []
  const whole = (n: number) => `${n.toLocaleString('de-DE')} €`
  return [
    { line: 53, label: 'Eigene Umsätze (§ 19 UStG)', value: whole(f.revenueEuro), show: true },
    { line: 71, label: 'Leistungen aus der EU (§ 13b)', value: `${whole(f.euEuro)} · Steuer ${euro(f.euTaxCents)}`, show: f.euEuro !== 0 || f.euTaxCents !== 0 },
    { line: 73, label: 'Leistungen von außerhalb der EU (§ 13b)', value: `${whole(f.otherEuro)} · Steuer ${euro(f.otherTaxCents)}`, show: f.otherEuro !== 0 || f.otherTaxCents !== 0 },
    { line: 124, label: 'Umsatzsteuer des Jahres', value: euro(f.taxCents), show: true },
    { line: 125, label: 'Laut Voranmeldungen', value: euro(f.prepaidCents), show: true },
    { line: 126, label: f.finalCents < 0 ? 'Erstattung' : 'Abschlusszahlung', value: euro(f.finalCents), show: true },
  ].filter(l => l.show)
})
const forms = computed(() => {
  const d = data.value
  if (!d) return []
  return [
    { kind: 'vat' as const, title: 'Umsatzsteuererklärung', file: `umsatzsteuererklaerung-${d.year}`, form: d.vat },
    { kind: 'euer' as const, title: 'Anlage EÜR', file: `anlage-euer-${d.year}`, form: d.euer },
  ]
})
</script>

<template>
  <UAlert v-if="error" color="error" variant="subtle" :title="errorMessage(error)" />
  <template v-else-if="data">
    <UCard class="max-w-3xl">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Ans Finanzamt
        </h2>
      </template>
      <p class="text-sm">
        Umsatzsteuererklärung, Anlage EÜR und Einkommensteuererklärung {{ data.year }} sind bis zum <strong>{{ day(data.dueDate) }}</strong> fällig (ohne Steuerberatung).
        Die ersten beiden sendest du hier. Die Einkommensteuererklärung machst du außerhalb des ERP, in Mein ELSTER oder einem Steuerprogramm.<template v-if="profitCents !== null">
          Dort trägst du in der Anlage G {{ profitCents < 0 ? 'den Verlust (mit Minus)' : 'den Gewinn' }} ein: <strong>{{ euro(profitCents) }}</strong>.
        </template> Sende die Anlage EÜR nur einmal, also nicht zusätzlich von dort.
      </p>
      <form class="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_12rem_auto]" @submit.prevent="save">
        <UFormField label="Art des Betriebs">
          <UInput v-model="form.businessType" :maxlength="100" placeholder="z. B. IT-Dienstleistungen" class="w-full" />
        </UFormField>
        <UFormField label="Beginn des Betriebs">
          <UInput v-model="form.businessStartedOn" type="date" class="w-full" />
        </UFormField>
        <UButton type="submit" color="neutral" variant="outline" :loading="busy === 'business'">
          Speichern
        </UButton>
      </form>
    </UCard>

    <div class="grid items-start gap-4 lg:grid-cols-2">
      <UCard v-for="f in forms" :key="f.kind">
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold text-highlighted">
              {{ f.title }} {{ data.year }}
            </h2>
            <UBadge v-if="f.form.filed" color="success" variant="subtle" label="Abgegeben" />
          </div>
        </template>
        <div class="space-y-3 text-sm">
          <template v-if="f.kind === 'vat'">
            <ul class="divide-y divide-default">
              <li v-for="l in vatLines" :key="l.line" class="flex flex-wrap justify-between gap-x-3 py-1">
                <span><span class="text-muted">Zeile {{ l.line }}</span> {{ l.label }}</span>
                <span class="tabular-nums">{{ l.value }}</span>
              </li>
            </ul>
            <p v-if="data.vat.fields">
              {{ vatOutcome(data.vat.fields) }}
            </p>
          </template>
          <p v-else>
            Gesendet werden die Beträge oben und das Anlagenverzeichnis (ohne geringwertige Wirtschaftsgüter).
          </p>
          <UAlert v-for="h in f.form.hints" :key="h" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="h" />
          <template v-if="f.form.blockers.length > 0">
            <UAlert v-for="b in f.form.blockers" :key="b" color="neutral" variant="subtle" icon="i-lucide-info" :title="b" />
            <ElsterTransmissions :transmissions="data.transmissions.filter(t => t.kind === f.kind)" api="/api/erp/annual/transmissions" />
          </template>
          <ElsterSend
            v-else api="/api/erp/annual" :body="{ kind: f.kind, year: data.year }" :file-name="f.file" :missing="data.missing" :missing-test="data.missingTest"
            :has-certificate="data.hasCertificate" :problems="f.form.problems" :subject="`Die ${f.form.filed ? 'berichtigte ' : ''}${f.title} ${data.year}`"
            :send-label="f.form.filed ? 'Berichtigung senden' : `${f.title} senden`" settings-link="/erp/vat#elster" @sent="refresh">
            <ElsterTransmissions :transmissions="data.transmissions.filter(t => t.kind === f.kind)" api="/api/erp/annual/transmissions" />
          </ElsterSend>
        </div>
      </UCard>
    </div>
  </template>
</template>
