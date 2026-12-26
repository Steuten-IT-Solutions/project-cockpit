<script setup lang="ts">
import { activeNav, navFor, quickActionsFor, SETTINGS_ITEM } from '#shared/lib/navigation'

// Frame of every page. Wide screens (from 1024 px, Tailwind "lg"): a sidebar with all areas on
// the left and a top bar with the search. Phones and tablets: a slim top bar and a tab bar at
// the bottom (Start, Kalender, "+", Suche, Mehr), where the thumb reaches it.
const session = useCockpitSession()
const route = useRoute()
const searchOpen = useSearchWindow()
const active = computed(() => activeNav(route.path))
// Only what the user's roles open (the server checks them again on every request).
const access = useAccess()
const navGroups = computed(() => navFor(access.roles.value))
const quickActions = computed(() => quickActionsFor(access.roles.value))
const busy = ref(false)
const plusOpen = ref(false)
// "Back" on the phone closes the "+" drawer instead of leaving the page underneath.
const { leaveTo: leaveDrawerTo } = useBackCloses(plusOpen)

// The counters; fetched again on every page change, so a paid invoice or a resolved alert
// disappears from the sidebar without a reload.
const { data: badges, refresh: refreshBadges } = useBadges()
watch(() => route.path, () => {
  if (session.value?.user) refreshBadges()
})
// The number of open tasks on the installed app's icon (see useAppBadge for where it shows).
useAppBadge(badges, () => Boolean(session.value?.user))
function badge(to: string): { count: number, alarm: boolean } | null {
  const b = badges.value
  // Start: everything still to do; red when something urgent is among it (as on the start page).
  if (to === '/' && b.total > 0) return { count: b.total, alarm: b.alerts + b.overdueInvoices + b.redCi > 0 }
  if (to === '/erp/invoices' && b.overdueInvoices > 0) return { count: b.overdueInvoices, alarm: true }
  if (to === '/erp/incoming' && b.mailWaiting > 0) return { count: b.mailWaiting, alarm: false }
  if (to === '/erp/app-orders' && b.appOrders > 0) return { count: b.appOrders, alarm: false }
  if (to === '/bug-reports' && b.bugReports > 0) return { count: b.bugReports, alarm: false }
  if (to === '/alerts' && b.alerts > 0) return { count: b.alerts, alarm: true }
  return null
}

// The tab bar; the middle "+" and "Suche" are buttons, not links.
// The second tab is the user's own calendar (every user has one); invoices are under "Mehr".
const TABS = computed(() => [
  { to: '/', label: 'Start', icon: 'i-lucide-house' },
  { to: '/calendar', label: 'Kalender', icon: 'i-lucide-calendar-days' },
])
/** "Mein Kalender" is not part of the sidebar's areas, so its tab also counts by the path itself. */
const tabActive = (to: string) => active.value === to || route.path === to
const moreActive = computed(() => route.path === '/more' || (active.value !== null && !TABS.value.some(t => tabActive(t.to))))

async function logout() {
  busy.value = true
  try {
    await cockpitPost('/api/logout')
    // No numbers of the company on the icon of a logged-out app.
    setAppBadge(0)
    await refreshCockpitSession()
    await navigateTo('/login')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="min-h-screen bg-default">
    <template v-if="session?.user">
      <!-- Sidebar, wide screens only -->
      <aside class="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-4 overflow-y-auto border-r border-default bg-elevated/30 px-3 py-4 lg:flex" aria-label="Hauptnavigation">
        <NuxtLink to="/" class="flex items-center gap-3 px-2">
          <img src="/logo-s.svg" alt="" width="36" height="36" class="size-9 rounded-lg bg-ink-200 p-1">
          <span class="leading-tight">
            <span class="block whitespace-nowrap text-sm font-semibold text-highlighted">Steuten IT Solutions</span>
            <span class="block text-xs text-muted">intern</span>
          </span>
        </NuxtLink>
        <nav class="flex flex-1 flex-col gap-4">
          <div v-for="group in navGroups" :key="group.label ?? 'start'" class="space-y-0.5">
            <p v-if="group.label" class="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-dimmed">
              {{ group.label }}
            </p>
            <NuxtLink
              v-for="item in group.items"
              :key="item.to"
              :to="item.to"
              class="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition"
              :class="active === item.to ? 'bg-elevated font-medium text-highlighted' : 'text-muted hover:bg-elevated/60 hover:text-highlighted'"
              :aria-current="active === item.to ? 'page' : undefined"
            >
              <UIcon :name="item.icon" class="size-[18px] shrink-0" :class="active === item.to ? 'text-primary' : ''" />
              <span class="min-w-0 flex-1 truncate">{{ item.label }}</span>
              <span
                v-if="badge(item.to)"
                class="rounded-full px-1.5 text-xs tabular-nums"
                :class="badge(item.to)!.alarm ? 'bg-error/15 text-error' : 'bg-elevated text-muted'"
              >{{ badge(item.to)!.count }}</span>
            </NuxtLink>
          </div>
          <div class="mt-auto space-y-0.5">
            <!-- Every user's own calendar sync (pages/calendar.vue). -->
            <NuxtLink
              to="/calendar"
              class="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition"
              :class="route.path === '/calendar' ? 'bg-elevated font-medium text-highlighted' : 'text-muted hover:bg-elevated/60 hover:text-highlighted'"
            >
              <UIcon name="i-lucide-calendar-sync" class="size-[18px] shrink-0" />Mein Kalender
            </NuxtLink>
            <NuxtLink
              v-if="access.canOpen(SETTINGS_ITEM.to)"
              :to="SETTINGS_ITEM.to"
              class="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition"
              :class="active === SETTINGS_ITEM.to ? 'bg-elevated font-medium text-highlighted' : 'text-muted hover:bg-elevated/60 hover:text-highlighted'"
            >
              <UIcon :name="SETTINGS_ITEM.icon" class="size-[18px] shrink-0" />{{ SETTINGS_ITEM.label }}
            </NuxtLink>
            <button type="button" class="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-muted transition hover:bg-elevated/60 hover:text-highlighted" :disabled="busy" @click="logout">
              <UIcon name="i-lucide-log-out" class="size-[18px] shrink-0" />Abmelden
            </button>
          </div>
        </nav>
      </aside>

      <div class="lg:pl-60">
        <!-- Top bar -->
        <header class="sticky top-0 z-20 border-b border-default bg-default/90 backdrop-blur">
          <div class="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
            <NuxtLink to="/" class="flex items-center gap-2.5 lg:hidden">
              <img src="/logo-s.svg" alt="" width="32" height="32" class="size-8 rounded-lg bg-ink-200 p-1">
              <span class="font-semibold text-highlighted">Steuten IT Solutions</span>
            </NuxtLink>
            <div class="hidden max-w-xl flex-1 lg:block">
              <SearchField />
            </div>
            <div class="ml-auto flex items-center gap-2">
              <UButton
                v-if="access.can('super')"
                to="/alerts"
                color="neutral"
                variant="ghost"
                icon="i-lucide-bell"
                :aria-label="badges.alerts > 0 ? `Warnungen: ${badges.alerts} offen` : 'Warnungen'"
                class="relative"
              >
                <span v-if="badges.alerts > 0" class="absolute right-1.5 top-1.5 size-2 rounded-full bg-error" />
              </UButton>
            </div>
          </div>
        </header>

        <main class="mx-auto max-w-6xl px-4 pb-28 pt-6 lg:pb-10">
          <OfflineSync />
          <slot />
        </main>
      </div>

      <!-- Tab bar, phones and tablets -->
      <nav class="fixed inset-x-0 bottom-0 z-30 border-t border-default bg-default/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Hauptnavigation">
        <ul class="mx-auto grid max-w-md grid-cols-5 items-end px-2 pt-1.5 pb-2 text-[11px]">
          <li v-for="tab in TABS" :key="tab.to">
            <NuxtLink :to="tab.to" class="flex flex-col items-center gap-0.5 py-1" :class="tabActive(tab.to) ? 'font-semibold text-primary' : 'text-muted'" :aria-current="tabActive(tab.to) ? 'page' : undefined">
              <span class="relative">
                <UIcon :name="tab.icon" class="size-6" />
                <!-- Start: the number of open tasks; other tabs: a red dot when something is urgent. -->
                <span
                  v-if="tab.to === '/' && badge(tab.to)"
                  class="absolute -right-2.5 -top-1 min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4 tabular-nums text-inverted"
                  :class="badge(tab.to)!.alarm ? 'bg-error' : 'bg-primary'"
                >{{ badge(tab.to)!.count > 99 ? '99+' : badge(tab.to)!.count }}</span>
                <span v-else-if="badge(tab.to)?.alarm" class="absolute -right-1 -top-0.5 size-2 rounded-full bg-error" />
              </span>
              {{ tab.label }}
            </NuxtLink>
          </li>
          <li class="flex justify-center">
            <UDrawer v-model:open="plusOpen" title="Neu anlegen" description="Was möchtest du erfassen?">
              <button type="button" class="-mt-6 flex flex-col items-center gap-0.5 text-muted" aria-label="Neu anlegen">
                <span class="grid size-12 place-items-center rounded-full bg-primary text-inverted shadow-lg">
                  <UIcon name="i-lucide-plus" class="size-6" />
                </span>
                Neu
              </button>
              <template #body>
                <div class="grid grid-cols-2 gap-3 pb-4">
                  <!-- A plain link: leaveDrawerTo() navigates, see useBackCloses. -->
                  <a
                    v-for="a in quickActions"
                    :key="a.to"
                    :href="a.to"
                    class="flex flex-col gap-2 rounded-xl border border-default bg-elevated/40 p-4"
                    @click.prevent="leaveDrawerTo(a.to)"
                  >
                    <span class="grid size-10 place-items-center rounded-lg bg-primary/15 text-primary"><UIcon :name="a.icon" class="size-5" /></span>
                    <span class="font-medium text-highlighted">{{ a.label }}</span>
                    <span class="text-xs text-muted">{{ a.hint }}</span>
                  </a>
                </div>
              </template>
            </UDrawer>
          </li>
          <li>
            <button type="button" class="flex w-full flex-col items-center gap-0.5 py-1 text-muted" @click="searchOpen = true">
              <UIcon name="i-lucide-search" class="size-6" />
              Suche
            </button>
          </li>
          <li>
            <NuxtLink to="/more" class="flex flex-col items-center gap-0.5 py-1" :class="moreActive ? 'font-semibold text-primary' : 'text-muted'">
              <span class="relative">
                <UIcon name="i-lucide-layout-grid" class="size-6" />
                <span v-if="badges.alerts > 0 || badges.mailWaiting > 0" class="absolute -right-1 -top-0.5 size-2 rounded-full" :class="badges.alerts > 0 ? 'bg-error' : 'bg-primary'" />
              </span>
              Mehr
            </NuxtLink>
          </li>
        </ul>
      </nav>

      <GlobalSearch />
    </template>

    <!-- Not logged in (error pages): only the logo and the page -->
    <template v-else>
      <header class="border-b border-default">
        <div class="mx-auto flex max-w-6xl items-center gap-2.5 px-4 py-3">
          <img src="/logo-s.svg" alt="" width="32" height="32" class="size-8 rounded-lg bg-ink-200 p-1">
          <span class="font-semibold text-highlighted">Steuten IT Solutions</span>
        </div>
      </header>
      <main class="mx-auto max-w-6xl px-4 py-6">
        <slot />
      </main>
    </template>
  </div>
</template>
