<script setup lang="ts">
import { RATE_SUBJECT } from '#shared/lib/signatures'

// The order a private customer confirms before a paid appointment: what is done, the price and
// where the link goes. Used on the appointment card (CalendarEventOrder.vue) and in the question
// right after saving an appointment (CalendarEventDialogs.vue).
const props = defineProps<{
  eventId: string
  /** The appointment's title, proposed as the service. */
  title: string
  /** The agreed hourly rate, null without an agreement. */
  price: string | null
  email: string | null
  /** Label of the button that sends nothing. */
  cancelLabel: string
}>()
const emit = defineEmits<{ sent: [], cancel: [] }>()
const { busy, run } = useAction()

const form = reactive({ subject: ['', '(ohne Titel)'].includes(props.title.trim()) ? RATE_SUBJECT : props.title, price: props.price ?? '', to: props.email ?? '' })
async function send() {
  if (await run('send', () => cockpitPost(`/api/calendar/event-order?id=${encodeURIComponent(props.eventId)}`, { ...form })) !== null) emit('sent')
}
</script>

<template>
  <form class="space-y-3" @submit.prevent="send">
    <UFormField label="Leistung" required help="Das liest der Kunde. Den Termin trägt das Cockpit ein.">
      <UTextarea v-model="form.subject" :rows="2" :maxlength="2000" autoresize class="w-full" />
    </UFormField>
    <UFormField label="Preis" required :help="price === null ? 'Mit diesem Kunden ist noch kein Stundensatz vereinbart. Trag hier den Stundensatz oder Endpreis ein.' : 'Der vereinbarte Stundensatz. Die Dauer musst du nicht angeben.'">
      <UTextarea v-model="form.price" :rows="2" :maxlength="500" autoresize placeholder="z. B. 90,00 € je Stunde, abgerechnet auf die Minute genau" class="w-full" />
    </UFormField>
    <UFormField label="E-Mail" required>
      <UInput v-model="form.to" type="email" required class="w-full" />
    </UFormField>
    <div class="flex flex-wrap gap-2">
      <UButton type="submit" icon="i-lucide-send" :loading="busy === 'send'">
        Link senden
      </UButton>
      <UButton color="neutral" variant="ghost" :disabled="busy === 'send'" @click="emit('cancel')">
        {{ cancelLabel }}
      </UButton>
    </div>
  </form>
</template>
