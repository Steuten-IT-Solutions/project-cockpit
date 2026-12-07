<script setup lang="ts">
// "Mein Kalender": every user sets up their own calendars here (see components/CalendarSync.vue).
useHead({ title: 'Mein Kalender · Cockpit' })
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-2xl font-semibold text-highlighted">
      Mein Kalender
    </h1>
    <CalendarSync />
  </div>
</template>
