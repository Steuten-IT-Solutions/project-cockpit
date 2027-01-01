<script setup lang="ts">
import { RATE_SUBJECT } from '#shared/lib/signatures'
import type { CalendarEventOrder } from '#shared/types/calendar'

// The order a private customer confirms before a paid appointment: what is done, the price and
// where the link goes. Or the customer signs right here, on the user's device (pages/erp/sign.vue). Used on the appointment card (CalendarEventOrder.vue) and in the question
// right after saving an appointment (CalendarEventDialogs.vue).
const props = defineProps<{
  eventId: string
  /** The appointment's title, proposed as the service. */
  title: string
  /** The customer's e-mail address, the agreed rate and the articles to choose from. */
  state: CalendarEventOrder
  /** Label of the button that sends nothing. */
  cancelLabel: string
}>()
const emit = defineEmits<{ sent: [], cancel: [] }>()
const { busy, run } = useAction()

// The user picks the article; its price for this customer is written into the price field, where it
// can still be changed. Proposed first: the agreed hourly rate, else the default article.
const AGREED = 'agreed'
const choices = computed(() => [
  ...(props.state.agreedRate === null ? [] : [{ value: AGREED, label: 'Vereinbarter Stundensatz', price: props.state.agreedRate, source: 'agreed' as const }]),
  ...props.state.articles.map(a => ({ value: String(a.id), label: a.name, price: a.price, source: a.source })),
])
const article = ref(props.state.agreedRate !== null ? AGREED : props.state.defaultArticleId !== null ? String(props.state.defaultArticleId) : '')
const chosen = computed(() => choices.value.find(c => c.value === article.value) ?? null)
const PRICE_HELP = {
  agreed: 'Der vereinbarte Stundensatz. Die Dauer musst du nicht angeben.',
  standard: 'Der Preis des Artikels für diesen Kunden. Du kannst ihn hier ändern.',
  uncategorized: 'Der Preis ohne Kategorie: Dieser Kunde hat noch keine Kundenkategorie (z. B. „Privat“). Bitte prüfe ihn.',
}
const priceHelp = computed(() => (chosen.value === null ? 'Wähle einen Artikel oder trag den Stundensatz oder Endpreis selbst ein.' : PRICE_HELP[chosen.value.source]))

const form = reactive({ subject: ['', '(ohne Titel)'].includes(props.title.trim()) ? RATE_SUBJECT : props.title, price: chosen.value?.price ?? '', to: props.state.email ?? '' })
watch(chosen, (c) => {
  if (c !== null) form.price = c.price
})
async function send() {
  if (await run('send', () => cockpitPost(`/api/calendar/event-order?id=${encodeURIComponent(props.eventId)}`, { ...form })) !== null) emit('sent')
}
/** Stores the order and opens the page on which the customer reads and signs it. */
async function signHere() {
  const order = await run('onsite', () => cockpitPost<{ id: number }>(`/api/calendar/event-order?id=${encodeURIComponent(props.eventId)}`, { ...form, onsite: true }))
  if (order === null) return
  emit('sent')
  await navigateTo(`/erp/sign?id=${order.id}`)
}
</script>

<template>
  <form class="space-y-3" @submit.prevent="send">
    <UFormField label="Leistung" required help="Das liest der Kunde. Den Termin trägt das Cockpit ein.">
      <UTextarea v-model="form.subject" :rows="2" :maxlength="2000" autoresize class="w-full" />
    </UFormField>
    <UFormField v-if="choices.length > 0" label="Artikel">
      <USelect v-model="article" :items="choices" value-key="value" placeholder="Artikel wählen" class="w-full" />
    </UFormField>
    <UFormField label="Preis" required :help="priceHelp">
      <UTextarea v-model="form.price" :rows="2" :maxlength="500" autoresize placeholder="z. B. 90,00 € je Stunde, abgerechnet auf die Minute genau" class="w-full" />
    </UFormField>
    <UFormField label="E-Mail" help="Für den Link. Beim Unterschreiben vor Ort nicht nötig.">
      <UInput v-model="form.to" type="email" required class="w-full" />
    </UFormField>
    <div class="flex flex-wrap gap-2">
      <UButton type="submit" icon="i-lucide-send" :loading="busy === 'send'" :disabled="busy === 'onsite'">
        Link senden
      </UButton>
      <UButton icon="i-lucide-signature" color="neutral" variant="outline" :loading="busy === 'onsite'" :disabled="busy === 'send'" @click="signHere">
        Vor Ort unterschreiben
      </UButton>
      <UButton color="neutral" variant="ghost" :disabled="busy !== null" @click="emit('cancel')">
        {{ cancelLabel }}
      </UButton>
    </div>
  </form>
</template>
