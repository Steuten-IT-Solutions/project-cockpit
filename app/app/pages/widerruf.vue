<script setup lang="ts">
import type { ConfirmationView } from '#shared/types/erp'

// The online withdrawal function (§ 356a BGB) for contracts confirmed by link. Open to anyone; the
// link of a contract (?token=) only fills in the form. The labels of the buttons are the ones the
// law names. See server/lib/erp/withdrawals.ts.
definePageMeta({ layout: 'plain' })
useHead({ title: 'Vertrag widerrufen' })
const route = useRoute()
const token = String(route.query.token ?? '')
const { time } = useFormat()
const { data } = await useAsyncData('withdrawal', async () =>
  (token === '' ? null : await useRequestFetch()<{ confirmation: ConfirmationView }>('/api/confirm', { query: { token } }).catch(() => null)))
const c = data.value?.confirmation ?? null
const known = c !== null && c.signedAt !== null ? c : null
const form = reactive({ name: known?.signerName ?? '', contract: known === null ? '' : `${known.name} vom ${time(known.signedAt).slice(0, 10)}`, email: known?.sentTo ?? '' })
const step = ref<'form' | 'check' | 'done'>('form')
const busy = ref(false)
const error = ref<string | null>(null)
const result = ref<{ receivedAt: string, receipt: boolean } | null>(null)

async function send() {
  busy.value = true
  error.value = null
  try {
    result.value = await cockpitPost<{ receivedAt: string, receipt: boolean }>('/api/withdrawal', { ...form, token })
    step.value = 'done'
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <UCard v-if="step === 'done' && result">
      <h1 class="text-xl font-semibold text-highlighted">
        Ihr Widerruf ist eingegangen
      </h1>
      <p class="mt-2 text-sm">
        {{ form.contract }}, eingegangen am {{ time(result.receivedAt) }} Uhr.
        {{ result.receipt ? `Die Eingangsbestätigung schicken wir an ${form.email}.` : 'Die Eingangsbestätigung konnte gerade nicht gesendet werden. Bitte speichern Sie diese Seite; wir melden uns bei Ihnen.' }}
      </p>
    </UCard>

    <form v-else-if="step === 'form'" class="space-y-4" @submit.prevent="step = 'check'">
      <div>
        <h1 class="text-xl font-semibold text-highlighted">
          Vertrag widerrufen
        </h1>
        <p class="mt-1 text-sm text-muted">
          Hier können Sie als Verbraucher einen Vertrag mit uns widerrufen. Einen Grund müssen Sie nicht nennen.
        </p>
      </div>
      <UCard>
        <div class="space-y-4">
          <UFormField label="Ihr Name" required>
            <UInput v-model="form.name" :maxlength="150" autocomplete="name" required class="w-full" />
          </UFormField>
          <UFormField label="Welchen Vertrag widerrufen Sie?" required help="Zum Beispiel die Nummer aus unserer E-Mail oder Leistung und Datum.">
            <UInput v-model="form.contract" :maxlength="500" required class="w-full" />
          </UFormField>
          <UFormField label="E-Mail für die Eingangsbestätigung" required>
            <UInput v-model="form.email" type="email" autocomplete="email" required class="w-full" />
          </UFormField>
          <UButton type="submit" size="xl" block>
            Weiter
          </UButton>
        </div>
      </UCard>
    </form>

    <div v-else class="space-y-4">
      <h1 class="text-xl font-semibold text-highlighted">
        Bitte prüfen Sie Ihre Angaben
      </h1>
      <UCard>
        <p>Hiermit widerrufe ich den folgenden Vertrag: <strong>{{ form.contract }}</strong></p>
        <p class="mt-2 text-sm text-muted">
          {{ form.name }} · {{ form.email }}
        </p>
        <UAlert v-if="error" color="error" variant="subtle" :title="error" class="mt-3" />
        <UButton size="xl" block class="mt-4" :loading="busy" @click="send">
          Widerruf bestätigen
        </UButton>
        <UButton block color="neutral" variant="ghost" class="mt-2" :disabled="busy" @click="step = 'form'">
          Angaben ändern
        </UButton>
      </UCard>
    </div>
    <CustomerFooter />
  </div>
</template>
