<script setup lang="ts">
import { appointmentLabel, contractName, orderStatus } from '#shared/lib/signatures'
import type { SignatureSummary } from '#shared/types/erp'

// One order without a quote in a list ("Aufträge", customer page).
const props = defineProps<{ order: SignatureSummary, withCustomer?: boolean, highlighted?: boolean }>()
defineEmits<{ click: [] }>()
const session = useCockpitSession()
const timezone = computed(() => session.value?.timezone ?? 'Europe/Berlin')
const { time } = useFormat()
const status = computed(() => orderStatus(props.order, new Date().toISOString().slice(0, 19).replace('T', ' ')))
/** Older orders have no number; they are called "Auftrag Nr. 8". */
const name = computed(() => props.order.number ?? contractName(props.order))
</script>

<template>
  <RecordRow :to="`/erp/order?id=${order.id}`" :icon="status.icon" :color="status.color" :highlighted="highlighted" @click="$emit('click')">
    <strong>{{ name }}</strong> <span class="ml-1">{{ withCustomer ? order.customerName : order.subject }}</span>
    <template #detail>
      <template v-if="order.appointmentStart">
        Termin {{ appointmentLabel(order.appointmentStart, order.appointmentAllDay, timezone) }}{{ order.appointmentCount > 1 ? ` und ${order.appointmentCount - 1} weitere` : '' }}
      </template>
      <template v-else>
        vom {{ time(order.createdAt) }}
      </template>
      <template v-if="withCustomer">
        · {{ order.subject }}
      </template>
    </template>
    <template #aside>
      <UBadge :color="status.color" variant="subtle" size="sm" :label="status.label" />
    </template>
  </RecordRow>
</template>
