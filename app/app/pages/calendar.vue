<script setup lang="ts">
// "Mein Kalender": every user sees their own Microsoft 365 calendar (components/CalendarView.vue)
// and sets up which other calendars block it (components/CalendarSync.vue).
useHead({ title: 'Mein Kalender · Cockpit' })

const TABS = [
  { value: 'ansicht', label: 'Kalender', icon: 'i-lucide-calendar-days' },
  { value: 'abgleich', label: 'Abgleich', icon: 'i-lucide-calendar-sync' },
]
const view = useListState({ tab: 'ansicht' }, { tab: TABS.map(t => t.value) })
</script>

<template>
  <div class="space-y-4">
    <h1 class="text-2xl font-semibold text-highlighted">
      Mein Kalender
    </h1>
    <UTabs v-model="view.tab" :items="TABS" :content="false" variant="link" />
    <CalendarView v-if="view.tab === 'ansicht'" />
    <CalendarSync v-else />
  </div>
</template>
