<script setup lang="ts">
import { confirmLabel, EARLY_START, futureSentence, orderSentence, ordersNothing, RATE_BILLING, rateSentences, termsSentence } from '#shared/lib/signatures'
import { SMALL_BUSINESS_NOTE } from '#shared/lib/erp'
import type { ConfirmationView } from '#shared/types/erp'

// The page behind the link a customer gets by e-mail (ERP → Unterschriften → Link senden): read the
// papers, choose, confirm. Without a login; talks to the customer ("Sie").
definePageMeta({ layout: 'plain' })
const route = useRoute()
const token = computed(() => String(route.query.token ?? ''))
const { data, error: invalid, refresh } = await useFetch<{ confirmation: ConfirmationView }>('/api/confirm', { query: { token } })
const c = computed(() => data.value?.confirmation ?? null)
useHead({ title: computed(() => (c.value === null ? 'Link nicht mehr gültig' : `${c.value.name} bestätigen`)) })
const { time } = useFormat()
const { open: openFile, busy: fileBusy } = useOpenFile()
const file = (part: string) => openFile(`/api/confirm/file?part=${part}&token=${encodeURIComponent(token.value)}`)

const papers = computed(() => (c.value === null
  ? []
  : [
      ...(c.value.kind === 'terms' ? [] : [{ part: 'order', label: c.value.kind === 'rate' ? 'Vereinbarung' : 'Auftrag', icon: 'i-lucide-file-text' }]),
      ...(c.value.facts.termsDate !== null ? [{ part: 'terms', label: 'AGB', icon: 'i-lucide-scale' }] : []),
      ...(c.value.facts.withdrawal ? [{ part: 'withdrawal', label: 'Widerrufsbelehrung', icon: 'i-lucide-undo-2' }] : []),
    ]))

// Nothing is ticked beforehand: each of these must be the customer's own decision.
const form = reactive({ signerName: c.value?.facts.consumer ? c.value.customerName : '', earlyStart: false, termsFuture: false })
const busy = ref(false)
const error = ref<string | null>(null)
const copyFailed = ref(false)
async function confirm() {
  busy.value = true
  error.value = null
  try {
    const result = await cockpitPost<{ copy: boolean }>('/api/confirm', { token: token.value, ...form })
    copyFailed.value = !result.copy
    await refresh()
    window.scrollTo({ top: 0 })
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
    <UCard v-if="invalid || !c">
      <h1 class="mb-2 text-lg font-semibold text-highlighted">
        Link nicht mehr gültig
      </h1>
      <p class="text-sm">
        Der Link ist abgelaufen oder wurde durch einen neueren ersetzt. Antworten Sie einfach auf unsere E-Mail, dann schicken wir Ihnen einen neuen.
      </p>
    </UCard>

    <div v-else-if="c.signedAt" class="space-y-4">
      <UCard>
        <div class="flex flex-col items-center gap-3 py-6 text-center">
          <UIcon name="i-lucide-circle-check" class="size-14 text-success" />
          <h1 class="text-xl font-semibold text-highlighted">
            Vielen Dank!
          </h1>
          <p class="text-muted">
            {{ c.name }}: bestätigt von {{ c.signerName }} am {{ time(c.signedAt) }} Uhr.
          </p>
          <p v-if="copyFailed" class="text-sm text-warning">
            Die Kopie konnte gerade nicht per E-Mail gesendet werden. Bitte speichern Sie das PDF hier.
          </p>
          <p v-else class="text-sm text-muted">
            Eine Kopie mit allen Anlagen schicken wir an {{ c.sentTo }}.
          </p>
          <p v-if="c.facts.withdrawal && !c.withdrawnAt" class="text-sm">
            {{ c.earlyStart ? 'Wir beginnen wie gewünscht schon vor Ablauf der Widerrufsfrist.' : c.appointmentEarly ? 'Wir beginnen erst nach Ablauf der Widerrufsfrist von 14 Tagen. Wegen Ihres Termins melden wir uns bei Ihnen.' : 'Wir beginnen nach Ablauf der Widerrufsfrist von 14 Tagen.' }}
          </p>
          <UButton icon="i-lucide-file-check" color="neutral" variant="outline" :loading="fileBusy" @click="file('signed')">
            PDF öffnen
          </UButton>
        </div>
      </UCard>
      <UCard v-if="c.facts.withdrawal">
        <p v-if="c.withdrawnAt" class="text-sm">
          Ihr Widerruf ist am {{ time(c.withdrawnAt) }} Uhr bei uns eingegangen.
        </p>
        <div v-else class="flex flex-wrap items-center justify-between gap-3">
          <p class="text-sm">
            Sie können diesen Vertrag binnen 14 Tagen widerrufen.
          </p>
          <UButton :to="`/widerruf?token=${encodeURIComponent(token)}`" icon="i-lucide-undo-2" color="neutral" variant="solid">
            Vertrag widerrufen
          </UButton>
        </div>
      </UCard>
    </div>

    <UCard v-else-if="c.appointmentState !== 'ok'">
      <h1 class="mb-2 text-lg font-semibold text-highlighted">
        {{ c.appointmentState === 'gone' ? 'Termin entfallen' : 'Termin geändert' }}
      </h1>
      <p class="text-sm">
        {{ c.name }}: Der Termin am {{ c.appointment }} {{ c.appointmentState === 'gone' ? 'findet nicht statt' : 'wurde verschoben' }}. Deshalb können Sie diesen Auftrag nicht mehr bestätigen, und es entstehen Ihnen keine Kosten. Wenn Sie Fragen haben, antworten Sie einfach auf unsere E-Mail.
      </p>
    </UCard>

    <form v-else class="space-y-4" @submit.prevent="confirm">
      <div>
        <h1 class="text-xl font-semibold text-highlighted">
          {{ c.kind === 'rate' ? 'Stundensatz-Vereinbarung' : c.kind === 'job' ? 'Ihr Auftrag' : 'Allgemeine Geschäftsbedingungen' }}
        </h1>
        <p class="text-sm text-muted">
          {{ c.name }} für {{ c.customerName }} · bis {{ time(c.expiresAt) }} Uhr
        </p>
      </div>

      <UCard>
        <h2 class="font-semibold text-highlighted">
          1. Unterlagen lesen
        </h2>
        <p class="mt-1 text-sm text-muted">
          Sie haben sie auch als Anhang unserer E-Mail.
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <UButton v-for="p in papers" :key="p.part" :icon="p.icon" color="neutral" variant="outline" :loading="fileBusy" @click="file(p.part)">
            {{ p.label }}
          </UButton>
        </div>
      </UCard>

      <UCard>
        <h2 class="font-semibold text-highlighted">
          2. Ihre Angaben
        </h2>
        <div class="mt-3 space-y-3 text-sm">
          <UFormField label="Vor- und Nachname" required>
            <UInput v-model="form.signerName" :maxlength="150" autocomplete="name" required class="w-full" />
          </UFormField>
          <p v-if="c.appointmentEarly" class="rounded-lg bg-elevated p-3">
            Zu Ihrem Termin am {{ c.appointment }} kann die Widerrufsfrist noch laufen. Wir arbeiten dann nur, wenn Sie das hier verlangen:
          </p>
          <label v-if="c.facts.withdrawal" class="flex items-start gap-3">
            <input v-model="form.earlyStart" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-primary">
            <span>{{ EARLY_START.join(' ') }} <span class="text-muted">(freiwillig; ohne diese Erklärung beginnen wir erst nach 14 Tagen)</span></span>
          </label>
          <label v-if="!ordersNothing(c.kind) && c.facts.termsDate && !c.termsAgreed" class="flex items-start gap-3">
            <input v-model="form.termsFuture" type="checkbox" class="mt-0.5 size-5 shrink-0 accent-primary">
            <span>{{ futureSentence(c.facts) }} <span class="text-muted">(freiwillig)</span></span>
          </label>
        </div>
      </UCard>

      <!-- What is ordered and what it costs stand right above the button (§ 312j Abs. 2 BGB). -->
      <UCard>
        <h2 class="font-semibold text-highlighted">
          3. {{ ordersNothing(c.kind) ? 'Vereinbaren' : 'Bestellen' }}
        </h2>
        <dl v-if="c.kind !== 'terms'" class="mt-3 space-y-3 rounded-lg bg-elevated p-4">
          <div>
            <dt class="text-sm text-muted">
              {{ c.kind === 'rate' ? 'Gilt für' : 'Leistung' }}
            </dt>
            <dd class="whitespace-pre-line font-medium text-highlighted">
              {{ c.subject }}
            </dd>
          </div>
          <div v-if="c.appointment">
            <dt class="text-sm text-muted">
              Termin
            </dt>
            <dd class="font-medium text-highlighted">
              {{ c.appointment }}
            </dd>
          </div>
          <div>
            <dt class="text-sm text-muted">
              {{ c.kind === 'rate' ? 'Stundensatz' : 'Preis' }}
            </dt>
            <dd class="whitespace-pre-line text-lg font-semibold text-highlighted">
              {{ c.price }}
            </dd>
            <dd v-if="c.smallBusiness" class="text-xs text-muted">
              {{ SMALL_BUSINESS_NOTE }}
            </dd>
          </div>
          <div v-if="c.kind === 'rate'">
            <dt class="text-sm text-muted">
              Abrechnung
            </dt>
            <dd class="text-sm">
              {{ RATE_BILLING }}
            </dd>
          </div>
          <div>
            <dt class="text-sm text-muted">
              Zahlung
            </dt>
            <dd class="text-sm">
              Auf Rechnung, zahlbar innerhalb von {{ c.paymentDays }} Tagen.
            </dd>
          </div>
        </dl>
        <div class="mt-3 space-y-2 text-sm">
          <p v-for="text in [orderSentence(c.facts), termsSentence(c.facts), ...(ordersNothing(c.kind) ? [futureSentence(c.facts)] : []), ...rateSentences(c.facts)].filter(t => t !== '')" :key="text">
            {{ text }}
          </p>
        </div>
        <UAlert v-if="error" color="error" variant="subtle" :title="error" class="mt-3" />
        <UButton type="submit" size="xl" block class="mt-4" :disabled="form.signerName.trim() === ''" :loading="busy">
          {{ confirmLabel(c.kind) }}
        </UButton>
        <p class="mt-3 text-xs text-muted">
          Mit dem Klick kommt der Vertrag zustande. Bis dahin können Sie alle Eingaben auf dieser Seite ändern. Wir speichern den Vertragstext und schicken ihn Ihnen danach als PDF per E-Mail. Die Vertragssprache ist Deutsch.
        </p>
      </UCard>
    </form>
    <CustomerFooter :withdrawal="c?.facts.withdrawal && c.signedAt === null" />
  </div>
</template>
