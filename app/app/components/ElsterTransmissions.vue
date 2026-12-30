<script setup lang="ts">
// Transmissions over ELSTER with what was sent: the protocol ERiC printed (PDF) and the data the
// ERP handed over (XML). Used for the monthly VAT returns and the yearly returns.

interface Transmission { id: number, test: boolean, ok: boolean, ticket: string | null, messages: string[], hasProtocol: boolean, createdAt: string }
/** api: the address in front of "/<id>" (protocol) and "/<id>/xml". */
defineProps<{ transmissions: Transmission[], api: string }>()
const { time } = useFormat()
const { open } = useOpenFile()
</script>

<template>
  <ul v-if="transmissions.length > 0" class="space-y-1 border-t border-default pt-2 text-xs">
    <li v-for="t in transmissions" :key="t.id" class="flex flex-wrap items-center gap-2">
      <UBadge :color="t.ok ? 'success' : 'error'" variant="subtle" :label="t.ok ? 'übermittelt' : 'fehlgeschlagen'" />
      <span>{{ t.test ? 'Test' : 'Echt' }} · {{ time(t.createdAt) }}<template v-if="t.ticket"> · Ticket {{ t.ticket }}</template></span>
      <UButton v-if="t.hasProtocol" size="xs" color="neutral" variant="link" icon="i-lucide-file-text" @click="open(`${api}/${t.id}`)">
        Protokoll
      </UButton>
      <UButton size="xs" color="neutral" variant="link" icon="i-lucide-file-code" @click="open(`${api}/${t.id}/xml`)">
        Gesendete Daten (XML)
      </UButton>
      <span v-if="!t.ok && t.messages.length > 0" class="basis-full text-error">{{ t.messages.join(' ') }}</span>
    </li>
  </ul>
</template>
