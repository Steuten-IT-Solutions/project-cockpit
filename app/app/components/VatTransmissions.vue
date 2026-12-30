<script setup lang="ts">
import type { ElsterState } from '#shared/lib/elster'

// The transmissions of one month. Shown inside the send block and, once a month is filed and
// unchanged, on its own, so the protocols stay reachable after filing.

const props = defineProps<{ period: string, state: ElsterState }>()
const transmissions = computed(() => props.state.transmissions.filter(t => t.period === props.period))
</script>

<template>
  <ElsterTransmissions :transmissions="transmissions" api="/api/erp/vat/elster/transmissions" />
</template>
