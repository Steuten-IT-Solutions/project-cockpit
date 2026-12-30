<script setup lang="ts">
import type { Dashboard } from '#shared/types/cockpit'
import { euro, quantity, day } from '#shared/lib/erp'
import { quickActionsFor } from '#shared/lib/navigation'
import { attentionItems, greeting, type AttentionTone } from '#shared/lib/start'
import { ciBadge } from '#shared/lib/projects'

// The start page: ERP and operations together. Quick actions, the key figures, everything that
// needs attention today, and a tile per operations area (the former cockpit overview is now
// /projects).
useHead({ title: 'Start · Cockpit' })

interface Overview {
  hasSettings: boolean
  drafts: number
  unpaid: { count: number, cents: number }
  overdue: { count: number, cents: number }
  incoming: { count: number, cents: number, pendingEuro: string, dueSoon: number }
  subscriptions: { id: number, name: string, customerName: string, nextDate: string }[]
  time: { count: number, hoursMilli: number }
  overdueList: { id: number, number: string | null, customerName: string, dueDate: string | null, openCents: number, reminderLevel: number }[]
  today: string
}

// Each user sees the parts their roles open: the server fills the overview accordingly, and
// the operations dashboard is asked for by super users only (it would refuse the others).
const access = useAccess()
const quickActions = computed(() => quickActionsFor(access.roles.value))
const [{ data: erp }, { data: ops }, { data: badges }] = await Promise.all([
  useFetch<Overview>('/api/erp/overview'),
  useFetch<Dashboard>('/api/dashboard', { immediate: access.can('super') }),
  useBadges(),
])

// Hour and date in the cockpit's time zone (Europe/Berlin), so the page rendered on the server
// and the browser agree.
const timeZone = useCockpitSession().value?.timezone ?? 'Europe/Berlin'
const now = new Date()
const hour = Number(new Intl.DateTimeFormat('de-DE', { hour: 'numeric', hour12: false, timeZone }).format(now)) % 24
const dateText = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(now)

const attention = computed(() => (erp.value === undefined || erp.value === null)
  ? []
  : attentionItems({
      hasSettings: erp.value.hasSettings,
      drafts: erp.value.drafts,
      incomingDueSoon: erp.value.incoming.dueSoon,
      overdueList: erp.value.overdueList,
      mailWaiting: badges.value.mailWaiting,
      appOrders: badges.value.appOrders,
      bugReports: badges.value.bugReports,
      alerts: ops.value?.openAlerts ?? [],
      testSystems: (ops.value?.installations ?? []).filter(i => i.testSystem).map(i => i.id),
      projects: ops.value?.projects ?? [],
    }))
const SHOWN = 8
const urgent = computed(() => attention.value.filter(i => i.tone === 'fail').length)

const TONE_CLASS: Record<AttentionTone, string> = {
  fail: 'bg-error/15 text-error',
  warn: 'bg-warning/15 text-warning',
  info: 'bg-primary/15 text-primary',
}

// One tile per operations area, with a short state line.
const opsTiles = computed(() => {
  const d = ops.value
  const projects = d?.projects ?? []
  const red = projects.filter(p => ciBadge(p.ciStatus, p.ciConclusion)[1] === 'fail').length
  const installations = (d?.installations.length ?? 0) + (d?.reports.length ?? 0)
  const alerting = new Set((d?.openAlerts ?? []).map(a => a.installationId).filter(id => id !== null)).size
  const next = erp.value?.subscriptions[0]
  const tiles = [
    { to: '/projects', icon: 'i-lucide-folder-git-2', label: 'Projekte', state: projects.length === 0 ? 'noch keine Daten' : red > 0 ? `${projects.length} · ${red} mit roter CI` : `${projects.length} · CI grün`, alarm: red > 0 },
    { to: '/projects#installationen', icon: 'i-lucide-server', label: 'Installationen', state: installations === 0 ? 'keine Meldungen' : alerting > 0 ? `${installations} · ${alerting} mit Warnung` : `${installations} · in Ordnung`, alarm: alerting > 0 },
    { to: '/alerts', icon: 'i-lucide-triangle-alert', label: 'Warnungen', state: badges.value.alerts > 0 ? `${badges.value.alerts} offen` : 'keine offen', alarm: badges.value.alerts > 0 },
    { to: '/costs', icon: 'i-lucide-wallet', label: 'Kosten', state: 'Ausgaben je Projekt', alarm: false },
    { to: '/erp/subscriptions', icon: 'i-lucide-repeat', label: 'Wiederkehrend', state: next ? `nächste am ${day(next.nextDate)}` : 'keine aktiv', alarm: false },
    { to: '/erp/time', icon: 'i-lucide-timer', label: 'Zeiten', state: erp.value && erp.value.time.count > 0 ? `${quantity(erp.value.time.hoursMilli)} Std. offen` : 'alles abgerechnet', alarm: false },
  ]
  return tiles.filter(t => access.canOpen(t.to))
})
</script>

<template>
  <div v-if="erp" class="space-y-6">
    <div>
      <h1 class="text-2xl font-semibold text-highlighted">
        {{ greeting(hour, useCockpitSession().value?.user?.firstName ?? null) }}
      </h1>
      <p class="text-sm text-muted">
        {{ dateText }} · {{ urgent === 0 ? 'nichts Dringendes' : urgent === 1 ? '1 Sache braucht dich' : `${urgent} Dinge brauchen dich` }}
      </p>
    </div>

    <!-- On phones the search field sits right here; on wide screens it is in the top bar. -->
    <div class="lg:hidden">
      <SearchField large />
    </div>

    <!-- Quick actions; on phones the "+" in the tab bar offers the same. -->
    <div v-if="quickActions.length > 0" class="hidden gap-3 sm:grid sm:grid-cols-2 xl:grid-cols-4">
      <NuxtLink
        v-for="(a, index) in quickActions"
        :key="a.to"
        :to="a.to"
        class="flex items-center gap-3 rounded-xl border p-3.5 transition"
        :class="index === 0 ? 'border-transparent bg-primary text-inverted hover:bg-primary/90' : 'border-default bg-elevated/40 hover:border-primary/50'"
      >
        <span class="grid size-10 shrink-0 place-items-center rounded-lg" :class="index === 0 ? 'bg-black/10' : 'bg-primary/15 text-primary'">
          <UIcon :name="a.icon" class="size-5" />
        </span>
        <span class="min-w-0">
          <span class="block font-semibold" :class="index === 0 ? '' : 'text-highlighted'">{{ a.label }}</span>
          <span class="block text-xs opacity-75">{{ a.hint }}</span>
        </span>
      </NuxtLink>
    </div>

    <!-- Key figures -->
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <NuxtLink v-if="access.can('sales')" to="/erp/invoices?filter=unpaid" class="rounded-xl border border-default p-3.5 transition hover:border-primary/50">
        <span class="flex items-center gap-1.5 text-xs text-muted"><UIcon name="i-lucide-hourglass" class="size-4" />Offene Rechnungen</span>
        <span class="mt-1 block text-xl font-semibold tabular-nums text-highlighted sm:text-2xl">{{ euro(erp.unpaid.cents) }}</span>
        <span class="text-xs text-muted">{{ erp.unpaid.count === 1 ? '1 Rechnung' : `${erp.unpaid.count} Rechnungen` }}</span>
      </NuxtLink>
      <NuxtLink v-if="access.can('sales')" to="/erp/invoices?filter=overdue" class="rounded-xl border border-default p-3.5 transition hover:border-primary/50">
        <span class="flex items-center gap-1.5 text-xs text-muted"><UIcon name="i-lucide-alarm-clock" class="size-4" :class="erp.overdue.count > 0 ? 'text-error' : ''" />Überfällig</span>
        <span class="mt-1 block text-xl font-semibold tabular-nums sm:text-2xl" :class="erp.overdue.count > 0 ? 'text-error' : 'text-highlighted'">{{ euro(erp.overdue.cents) }}</span>
        <span class="text-xs text-muted">{{ erp.overdue.count === 1 ? '1 Rechnung' : `${erp.overdue.count} Rechnungen` }}</span>
      </NuxtLink>
      <NuxtLink v-if="access.can('purchasing')" to="/erp/incoming" class="rounded-xl border border-default p-3.5 transition hover:border-primary/50">
        <span class="flex items-center gap-1.5 text-xs text-muted"><UIcon name="i-lucide-inbox" class="size-4" />Eingang offen</span>
        <span class="mt-1 block text-xl font-semibold tabular-nums text-highlighted sm:text-2xl">{{ euro(erp.incoming.cents) }}</span>
        <span v-if="erp.incoming.pendingEuro !== ''" class="block text-xs text-muted">dazu {{ erp.incoming.pendingEuro }}</span>
        <span class="text-xs text-muted">{{ erp.incoming.count }} offen<span v-if="erp.incoming.dueSoon > 0">, {{ erp.incoming.dueSoon }} bald fällig</span></span>
      </NuxtLink>
      <NuxtLink v-if="access.can('sales')" to="/erp/time" class="rounded-xl border border-default p-3.5 transition hover:border-primary/50">
        <span class="flex items-center gap-1.5 text-xs text-muted"><UIcon name="i-lucide-timer" class="size-4" />Nicht abgerechnet</span>
        <span class="mt-1 block text-xl font-semibold tabular-nums text-highlighted sm:text-2xl">{{ quantity(erp.time.hoursMilli) }} Std.</span>
        <span class="text-xs text-muted">{{ erp.time.count === 1 ? '1 Eintrag' : `${erp.time.count} Einträge` }}</span>
      </NuxtLink>
    </div>

    <div class="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
      <!-- Needs attention -->
      <section class="overflow-hidden rounded-xl border border-default">
        <h2 class="flex items-center gap-2 border-b border-default px-4 py-3 font-semibold text-highlighted">
          <UIcon name="i-lucide-bell-ring" class="size-[18px]" />Braucht Aufmerksamkeit
        </h2>
        <p v-if="attention.length === 0" class="flex items-center gap-3 px-4 py-6 text-sm text-muted">
          <span class="grid size-9 place-items-center rounded-lg bg-success/15 text-success"><UIcon name="i-lucide-check" class="size-5" /></span>
          Alles erledigt. Keine überfälligen Rechnungen, keine Warnungen.
        </p>
        <ul v-else class="divide-y divide-default">
          <li v-for="item in attention.slice(0, SHOWN)" :key="item.key">
            <NuxtLink :to="item.to" class="flex items-center gap-3 px-4 py-2.5 transition hover:bg-elevated/50">
              <span class="grid size-9 shrink-0 place-items-center rounded-lg" :class="TONE_CLASS[item.tone]"><UIcon :name="item.icon" class="size-[18px]" /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium text-highlighted">{{ item.title }}</span>
                <span class="block truncate text-xs text-muted">{{ item.detail }}</span>
              </span>
              <span v-if="item.value" class="whitespace-nowrap text-sm font-semibold tabular-nums">{{ item.value }}</span>
              <UIcon v-else name="i-lucide-chevron-right" class="size-4 text-dimmed" />
            </NuxtLink>
          </li>
        </ul>
        <p v-if="attention.length > SHOWN" class="border-t border-default px-4 py-2 text-xs text-muted">
          und {{ attention.length - SHOWN }} weitere
        </p>
      </section>

      <!-- Operations at a glance -->
      <section v-if="opsTiles.length > 0" class="overflow-hidden rounded-xl border border-default">
        <h2 class="flex items-center gap-2 border-b border-default px-4 py-3 font-semibold text-highlighted">
          <UIcon name="i-lucide-activity" class="size-[18px]" />Betrieb und Abläufe
        </h2>
        <div class="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3">
          <NuxtLink v-for="t in opsTiles" :key="t.to" :to="t.to" class="flex flex-col gap-1.5 rounded-lg bg-elevated/50 p-3 transition hover:bg-elevated">
            <span class="grid size-9 place-items-center rounded-lg" :class="t.alarm ? 'bg-error/15 text-error' : 'bg-primary/15 text-primary'"><UIcon :name="t.icon" class="size-[18px]" /></span>
            <span class="text-sm font-medium text-highlighted">{{ t.label }}</span>
            <span class="text-xs text-muted">{{ t.state }}</span>
          </NuxtLink>
        </div>
      </section>
    </div>
  </div>
</template>
