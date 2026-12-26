<script setup lang="ts">
import { navFor, SETTINGS_ITEM } from '#shared/lib/navigation'

// "Mehr" in the phone tab bar: every area as a tile, grouped like the sidebar on wide screens.
useHead({ title: 'Alle Bereiche · Cockpit' })
const { data: badges } = useBadges()
const busy = ref(false)
// Shows whether this login was made with "Auf diesem Gerät angemeldet bleiben".
const session = useCockpitSession()
const { time } = useFormat()
const rememberUntil = computed(() => session.value?.rememberUntil ?? null)
// Only the areas the user's roles open.
const access = useAccess()
const groups = computed(() => navFor(access.roles.value).filter(g => g.label !== null))

function count(to: string): number {
  if (to === '/erp/invoices') return badges.value.overdueInvoices
  if (to === '/erp/incoming') return badges.value.mailWaiting
  if (to === '/erp/app-orders') return badges.value.appOrders
  if (to === '/bug-reports') return badges.value.bugReports
  if (to === '/alerts') return badges.value.alerts
  return 0
}

async function logout() {
  busy.value = true
  try {
    await cockpitPost('/api/logout')
    await refreshCockpitSession()
    await navigateTo('/login')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-2xl font-semibold text-highlighted">
      Alle Bereiche
    </h1>
    <section v-for="group in groups" :key="group.label!" class="space-y-2">
      <h2 class="text-xs font-medium uppercase tracking-wider text-muted">
        {{ group.label }}
      </h2>
      <div class="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
        <NuxtLink v-for="item in group.items" :key="item.to" :to="item.to" class="relative flex flex-col items-center gap-2 rounded-xl border border-default bg-elevated/40 px-1 py-3 text-center text-xs font-medium text-highlighted hover:border-primary/50">
          <span class="grid size-10 place-items-center rounded-lg bg-primary/15 text-primary"><UIcon :name="item.icon" class="size-5" /></span>
          <span class="hyphens-auto break-words" lang="de">{{ item.label }}</span>
          <span v-if="count(item.to) > 0" class="absolute right-2 top-2 rounded-full bg-error/15 px-1.5 text-[11px] tabular-nums text-error">{{ count(item.to) }}</span>
        </NuxtLink>
      </div>
    </section>
    <section class="space-y-2">
      <h2 class="text-xs font-medium uppercase tracking-wider text-muted">
        Konto
      </h2>
      <div class="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
        <NuxtLink v-if="access.canOpen(SETTINGS_ITEM.to)" :to="SETTINGS_ITEM.to" class="flex flex-col items-center gap-2 rounded-xl border border-default bg-elevated/40 px-1 py-3 text-center text-xs font-medium text-highlighted hover:border-primary/50">
          <span class="grid size-10 place-items-center rounded-lg bg-elevated text-muted"><UIcon :name="SETTINGS_ITEM.icon" class="size-5" /></span>
          {{ SETTINGS_ITEM.label }}
        </NuxtLink>
        <NuxtLink to="/calendar" class="flex flex-col items-center gap-2 rounded-xl border border-default bg-elevated/40 px-1 py-3 text-center text-xs font-medium text-highlighted hover:border-primary/50">
          <span class="grid size-10 place-items-center rounded-lg bg-elevated text-muted"><UIcon name="i-lucide-calendar-sync" class="size-5" /></span>
          Mein Kalender
        </NuxtLink>
        <NuxtLink to="/connections" class="flex flex-col items-center gap-2 rounded-xl border border-default bg-elevated/40 px-1 py-3 text-center text-xs font-medium text-highlighted hover:border-primary/50">
          <span class="grid size-10 place-items-center rounded-lg bg-elevated text-muted"><UIcon name="i-lucide-plug" class="size-5" /></span>
          Verbundene Apps
        </NuxtLink>
        <button type="button" class="flex flex-col items-center gap-2 rounded-xl border border-default bg-elevated/40 px-1 py-3 text-center text-xs font-medium text-highlighted hover:border-primary/50" :disabled="busy" @click="logout">
          <span class="grid size-10 place-items-center rounded-lg bg-elevated text-muted"><UIcon name="i-lucide-log-out" class="size-5" /></span>
          Abmelden
        </button>
      </div>
      <p v-if="rememberUntil" class="text-xs text-muted">
        Du bleibst auf diesem Gerät angemeldet, längstens bis {{ time(rememberUntil) }} Uhr (nach 14 Tagen ohne Nutzung früher).
      </p>
      <p v-else class="text-xs text-muted">
        Diese Anmeldung endet nach 2 Stunden ohne Nutzung. Damit du angemeldet bleibst: abmelden und beim Anmelden „Auf diesem Gerät angemeldet bleiben“ ankreuzen.
      </p>
    </section>
  </div>
</template>
