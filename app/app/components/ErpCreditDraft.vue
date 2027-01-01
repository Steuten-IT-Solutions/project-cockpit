<script setup lang="ts">
import { day, euro, lineNet, type LineForm, linesFromForm, lineToForm, quantity, totals, UNITS } from '#shared/lib/erp'
import type { InvoiceDetail } from '#shared/types/erp'

// The draft of a Rechnungskorrektur or Stornorechnung. Only the reason and, for a correction, the
// positions can be changed: customer, dates and tax treatment are those of the invoice.
const props = defineProps<{ invoice: InvoiceDetail, smallBusiness: boolean, today: string }>()
const emit = defineEmits<{ changed: [] }>()

const { busy, run } = useAction()
const { open: openFile, openTab } = useOpenFile()
const name = computed(() => (props.invoice.correction ? 'Rechnungskorrektur' : 'Stornorechnung'))
const reason = ref(props.invoice.note ?? '')
const lines = ref<LineForm[]>(props.invoice.lines.map(lineToForm))
const payload = () => ({ reason: reason.value, lines: lines.value })
const auto = useAutoSave({
  values: payload,
  save: async () => {
    await cockpitSend('PUT', `/api/erp/invoices/${props.invoice.id}/credit`, payload())
  },
})

// What the customer will read on the PDF: the amount credited and what the invoice amounts to then.
const credited = computed(() => {
  const parsed = linesFromForm(lines.value, false)
  return typeof parsed === 'string' ? null : totals(parsed).gross
})
const previous = computed(() => props.invoice.previousGrossCents ?? 0)
const tooMuch = computed(() => credited.value !== null && credited.value > previous.value)

async function preview() {
  // Opened before the request so that the browser does not block the new tab.
  const tab = openTab()
  if (!await auto.flush()) {
    tab?.close()
    return
  }
  await openFile(`/api/erp/invoices/${props.invoice.id}/preview`, tab)
}
const confirming = ref(false)
async function finalize() {
  if (!await auto.flush()) return
  const result = await run('finalize', () => cockpitPost(`/api/erp/invoices/${props.invoice.id}/finalize`))
  confirming.value = false
  if (result !== null) emit('changed')
}
async function remove() {
  auto.reset()
  const back = props.invoice.related[0]
  if (await run('delete', () => cockpitSend('DELETE', `/api/erp/invoices/${props.invoice.id}`)) !== null) await navigateTo(back ? `/erp/invoice?id=${back.id}` : '/erp/invoices')
}
</script>

<template>
  <div class="space-y-4">
    <PageTitle>{{ name }} (Entwurf)</PageTitle>
    <UCard>
      <form class="space-y-4" @submit.prevent="auto.flush()">
        <p class="text-sm text-muted">
          Zur Rechnung
          <NuxtLink v-if="invoice.related[0]" :to="`/erp/invoice?id=${invoice.related[0].id}`" class="underline">
            {{ invoice.precedingNumber }}
          </NuxtLink>
          an {{ invoice.customerName }}.
          <template v-if="invoice.correction">
            Entferne die Positionen, die bleiben, und setze Menge oder Preis auf das, was du gutschreibst. Gib die Werte ohne Minus ein, das setzt das Dokument selbst.
          </template>
          <template v-else>
            Sie hebt die ganze Rechnung auf. Danach kannst du eine neue Rechnung schreiben.
          </template>
        </p>
        <UFormField label="Grund" :hint="`optional, steht auf der ${name}`">
          <UInput v-model="reason" :maxlength="300" class="w-full" />
        </UFormField>
        <ErpLines v-if="invoice.correction" v-model="lines" :catalog="[]" :small-business="smallBusiness" periods />
        <ul v-else class="space-y-1 text-sm">
          <li v-for="(l, i) in invoice.lines" :key="i" class="flex justify-between gap-3">
            <span>{{ l.name }} · -{{ quantity(l.quantityMilli) }} {{ UNITS[l.unit] }}</span>
            <span class="tabular-nums">{{ euro(-lineNet(l)) }}</span>
          </li>
        </ul>
        <dl v-if="credited !== null" class="grid max-w-sm grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt>Gesamtbetrag der {{ invoice.correction ? 'Korrektur' : 'Stornierung' }}</dt>
          <dd class="text-right tabular-nums">
            {{ euro(-credited) }}
          </dd>
          <dt class="text-muted">
            Bisheriger Rechnungsbetrag
          </dt>
          <dd class="text-right tabular-nums text-muted">
            {{ euro(previous) }}
          </dd>
          <template v-if="!tooMuch">
            <dt class="font-semibold">
              Neuer Rechnungsbetrag
            </dt>
            <dd class="text-right font-semibold tabular-nums">
              {{ euro(previous - credited) }}
            </dd>
          </template>
        </dl>
        <UAlert v-if="tooMuch" color="warning" variant="subtle" title="Die Korrektur ist höher als der Rechnungsbetrag." />
        <div class="flex flex-wrap gap-2 border-t border-default pt-4">
          <AutoSaveStatus :auto="auto" class="w-full" />
          <UButton color="neutral" variant="outline" icon="i-lucide-eye" @click="preview">
            Vorschau (PDF)
          </UButton>
          <UButton variant="outline" icon="i-lucide-lock" @click="confirming = true">
            Festschreiben …
          </UButton>
          <UButton color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === 'delete'" @click="remove">
            Entwurf löschen
          </UButton>
        </div>
        <UAlert v-if="confirming" color="warning" variant="subtle" :title="`${name} festschreiben?`" role="alertdialog">
          <template #description>
            <p>Sie bekommt die nächste Nummer und das heutige Datum ({{ day(today) }}) und lässt sich danach nicht mehr ändern. Solange du sie nicht verschickt hast, kannst du sie noch zurückziehen.</p>
            <div class="mt-3 flex gap-2">
              <UButton size="sm" :loading="busy === 'finalize'" @click="finalize">
                Ja, festschreiben
              </UButton>
              <UButton size="sm" color="neutral" variant="ghost" @click="confirming = false">
                Abbrechen
              </UButton>
            </div>
          </template>
        </UAlert>
      </form>
    </UCard>
  </div>
</template>
