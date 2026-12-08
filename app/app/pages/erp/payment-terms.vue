<script setup lang="ts">
import { conditionsText, skontoPercentText } from '#shared/lib/paymentTerms'
import type { PaymentTerm } from '#shared/types/erp'

// Payment terms (Zahlungsbedingungen): payment period and optional Skonto. One is the default
// for all customers; a customer can get its own on the customer page. A new invoice copies the
// values of its customer's term, so changing a term here changes no existing invoice.
useHead({ title: 'Zahlungsbedingungen · Cockpit' })
const { data, refresh } = await useFetch<{ terms: PaymentTerm[], settingsDays: number }>('/api/erp/payment-terms')
const { busy, run } = useAction()

const showArchived = ref(false)
const list = computed(() => (data.value?.terms ?? []).filter(t => showArchived.value || !t.archived))
const hasDefault = computed(() => (data.value?.terms ?? []).some(t => t.isDefault && !t.archived))

const empty = () => ({ id: null as number | null, name: '', paymentDays: '14', skontoPercent: '', skontoDays: '', isDefault: false })
const form = reactive(empty())
const formOpen = ref(false)
const formError = ref<string | null>(null)

const body = () => ({ ...form, paymentDays: Number(form.paymentDays) })
// An existing term saves itself shortly after each change; a new one has the "Anlegen" button.
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/payment-terms/${form.id}`, body())
  },
  saved: refresh,
  enabled: () => formOpen.value && form.id !== null,
})

async function edit(t?: PaymentTerm) {
  // Save the one open so far before showing another.
  if (!await auto.flush()) return
  formError.value = null
  Object.assign(form, t
    ? { id: t.id, name: t.name, paymentDays: String(t.paymentDays), skontoPercent: skontoPercentText(t.skontoBp),
        skontoDays: t.skontoDays === null ? '' : String(t.skontoDays), isDefault: t.isDefault }
    : empty())
  auto.reset()
  formOpen.value = true
}
async function close() {
  if (await auto.flush()) formOpen.value = false
}

async function create() {
  if (form.id !== null) {
    await auto.flush()
    return
  }
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ message: string }>('POST', '/api/erp/payment-terms', body())
    useNotice().ok(result.message)
    formOpen.value = false
    await refresh()
  }
  catch (e) {
    formError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}

async function archive(t: PaymentTerm) {
  if (await run(`archive-${t.id}`, () => cockpitPost(`/api/erp/payment-terms/${t.id}/archive`, { archived: !t.archived })) !== null) await refresh()
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Zahlungsbedingungen
      </PageTitle>
      <UButton icon="i-lucide-plus" @click="edit()">
        Neue Zahlungsbedingung
      </UButton>
    </div>
    <p class="max-w-2xl text-sm text-muted">
      Eine Zahlungsbedingung legt das Zahlungsziel fest und auf Wunsch Skonto, z. B. 2 % bei Zahlung innerhalb von 7 Tagen.
      Die Standard-Bedingung gilt für alle Kunden; einem Kunden kannst du auf seiner Seite eine eigene geben.
      Neue Rechnungen übernehmen die Werte, im Entwurf kannst du sie noch ändern. Skonto steht auf der Rechnung und in der E-Rechnung.
    </p>
    <UAlert
v-if="!hasDefault" color="warning" variant="subtle" icon="i-lucide-info"
      :title="`Keine Standard-Bedingung: neue Rechnungen bekommen ${data.settingsDays} Tage Zahlungsziel aus den Einstellungen, ohne Skonto.`" />
    <USwitch v-model="showArchived" label="Archivierte zeigen" />

    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Noch keine Zahlungsbedingungen.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="t in list" :key="t.id" class="flex flex-wrap items-center justify-between gap-2 py-2" :class="t.archived ? 'opacity-60' : ''">
          <div class="min-w-0">
            <p class="font-medium text-highlighted">
              {{ t.name }}
              <UBadge v-if="t.isDefault" color="primary" variant="subtle" label="Standard" class="ml-1 align-middle" />
              <UBadge v-if="t.archived" color="neutral" variant="subtle" label="archiviert" class="ml-1 align-middle" />
            </p>
            <p class="text-xs text-muted">
              {{ conditionsText(t) }}
            </p>
          </div>
          <div class="flex gap-1">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="`${t.name} ändern`" @click="edit(t)" />
            <UButton
size="xs" color="neutral" variant="ghost" :icon="t.archived ? 'i-lucide-archive-restore' : 'i-lucide-archive'"
              :aria-label="t.archived ? `${t.name} wieder aktivieren` : `${t.name} archivieren`" :loading="busy === `archive-${t.id}`" @click="archive(t)" />
          </div>
        </li>
      </ul>
    </UCard>

    <UCard v-if="formOpen" class="max-w-2xl">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          {{ form.id === null ? 'Neue Zahlungsbedingung' : 'Zahlungsbedingung ändern' }}
        </h2>
      </template>
      <form class="space-y-3" @submit.prevent="create">
        <UAlert v-if="formError" color="error" variant="subtle" :title="formError" role="alert" />
        <UFormField label="Bezeichnung" required help="Nur für dich, z. B. „14 Tage netto“ oder „2 % Skonto 7 Tage“.">
          <UInput v-model="form.name" :maxlength="100" class="w-full" />
        </UFormField>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <UFormField label="Zahlungsziel (Tage)" required>
            <UInput v-model="form.paymentDays" type="number" min="0" max="120" class="w-full" />
          </UFormField>
          <UFormField label="Skonto (%)" hint="optional">
            <UInput v-model="form.skontoPercent" inputmode="decimal" placeholder="2" class="w-full" />
          </UFormField>
          <UFormField label="Skontofrist (Tage)" hint="ab Rechnungsdatum">
            <UInput v-model="form.skontoDays" type="number" min="0" max="120" :disabled="form.skontoPercent.trim() === ''" class="w-full" />
          </UFormField>
        </div>
        <UCheckbox v-model="form.isDefault" label="Standard für alle Kunden ohne eigene Zahlungsbedingung" />
        <p class="text-xs text-muted">
          Änderungen gelten für neue Rechnungen. Entwürfe und ausgestellte Rechnungen behalten ihre Werte.
        </p>
        <div v-if="form.id === null" class="flex gap-2">
          <UButton type="submit" :loading="busy === 'save'">
            Anlegen
          </UButton>
          <UButton color="neutral" variant="ghost" @click="formOpen = false">
            Abbrechen
          </UButton>
        </div>
        <div v-else class="flex flex-wrap items-center justify-between gap-2">
          <AutoSaveStatus :auto="auto" />
          <UButton color="neutral" variant="outline" @click="close">
            Fertig
          </UButton>
        </div>
      </form>
    </UCard>
  </div>
</template>
