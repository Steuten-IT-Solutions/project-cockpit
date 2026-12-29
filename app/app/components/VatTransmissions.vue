<script setup lang="ts">
import type { ElsterState } from '#shared/lib/elster'

// The transmissions of one month over ELSTER, with what was sent: the protocol ERiC printed (PDF)
// and the data the ERP handed over (XML). Shown inside the send block and, once a month is filed
// and unchanged, on its own, so the protocols stay reachable after filing.

const props = defineProps<{ period: string, state: ElsterState }>()
const { time } = useFormat()
const { open } = useOpenFile()
const transmissions = computed(() => props.state.transmissions.filter(t => t.period === props.period))
</script>

<template>
  <ul v-if="transmissions.length > 0" class="space-y-1 border-t border-default pt-2 text-xs">
    <li v-for="t in transmissions" :key="t.id" class="flex flex-wrap items-center gap-2">
      <UBadge :color="t.ok ? 'success' : 'error'" variant="subtle" :label="t.ok ? 'übermittelt' : 'fehlgeschlagen'" />
      <span>{{ t.test ? 'Test' : 'Echt' }} · {{ time(t.createdAt) }}<template v-if="t.ticket"> · Ticket {{ t.ticket }}</template></span>
      <UButton v-if="t.hasProtocol" size="xs" color="neutral" variant="link" icon="i-lucide-file-text" @click="open(`/api/erp/vat/elster/transmissions/${t.id}`)">
        Protokoll
      </UButton>
      <UButton size="xs" color="neutral" variant="link" icon="i-lucide-file-code" @click="open(`/api/erp/vat/elster/transmissions/${t.id}/xml`)">
        Gesendete Daten (XML)
      </UButton>
      <span v-if="!t.ok && t.messages.length > 0" class="basis-full text-error">{{ t.messages.join(' ') }}</span>
    </li>
  </ul>
</template>
