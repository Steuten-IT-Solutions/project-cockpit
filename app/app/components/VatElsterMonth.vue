<script setup lang="ts">
import type { ElsterState } from '#shared/lib/elster'
import { periodLabel } from '#shared/lib/vat'

// Checking and sending one month over ELSTER, inside the month's card on the page "Umsatzsteuer".
// A real transmission also records the month as filed with the transfer ticket.

defineProps<{ period: string, state: ElsterState, corrected: boolean }>()
const emit = defineEmits<{ sent: [] }>()
</script>

<template>
  <ElsterSend
    api="/api/erp/vat/elster" :body="{ period }" :file-name="`ustva-${period}`" :missing="state.missing" :missing-test="state.missingTest"
    :has-certificate="state.settings.certificateName !== null" :subject="`Die ${corrected ? 'berichtigte ' : ''}Voranmeldung ${periodLabel(period)}`"
    :send-label="corrected ? 'Berichtigung senden' : 'Voranmeldung senden'" settings-link="#elster" @sent="emit('sent')">
    <VatTransmissions :period="period" :state="state" />
  </ElsterSend>
</template>
