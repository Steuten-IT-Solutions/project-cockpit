<script setup lang="ts">
import type { CalendarSettings, CalendarSourceInfo } from '#shared/types/calendar'

// Einstellungen → Kalender: the calendar sync (server/lib/calendar). The cockpit reads other
// calendars by their secret iCal address and puts a "busy" blocker for each appointment into
// one Microsoft 365 calendar, so Microsoft Bookings no longer offers those times.
const { data, refresh } = await useFetch<CalendarSettings>('/api/erp/calendar')
const { busy, run } = useAction()
const { time } = useFormat()

const settingsForm = reactive({
  mailbox: data.value?.mailbox ?? 'christian.steuten@steuten-it-solutions.de',
  enabled: data.value?.enabled ?? false,
})
async function saveSettings() {
  if (await run('calendar', () => cockpitSend('PUT', '/api/erp/calendar', { ...settingsForm })) === null) {
    // Refused (e.g. Microsoft 365 not set up yet): show the stored state again.
    settingsForm.enabled = data.value?.enabled ?? false
  }
  await refresh()
}
async function syncNow() {
  await run('calendar-sync', () => cockpitSend('POST', '/api/erp/calendar/sync'))
  await refresh()
}

// One form for "new" and for editing; editId null = new calendar. The secret address is never
// sent back to the page, so when editing it stays empty and is only replaced if typed again.
const editId = ref<number | null>(null)
const formOpen = ref(false)
const sourceForm = reactive({ name: '', url: '', enabled: true })
function openNew() {
  editId.value = null
  Object.assign(sourceForm, { name: '', url: '', enabled: true })
  formOpen.value = true
}
function openEdit(source: CalendarSourceInfo) {
  editId.value = source.id
  Object.assign(sourceForm, { name: source.name, url: '', enabled: source.enabled })
  formOpen.value = true
}
async function saveSource() {
  const request = editId.value === null
    ? () => cockpitSend('POST', '/api/erp/calendar/sources', { ...sourceForm })
    : () => cockpitSend('PUT', `/api/erp/calendar/sources/${editId.value}`, { ...sourceForm })
  if (await run('source', request) !== null) {
    formOpen.value = false
    await refresh()
  }
}
async function removeSource() {
  if (editId.value === null) return
  if (await run('source-delete', () => cockpitSend('DELETE', `/api/erp/calendar/sources/${editId.value}`)) !== null) {
    formOpen.value = false
    await refresh()
  }
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <UCard id="kalender">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Kalender abgleichen
        </h2>
      </template>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="saveSettings">
        <p class="text-xs text-muted sm:col-span-2">
          Das Cockpit liest alle 15 Minuten die Kalender unten und trägt für jeden Termin einen Blocker „Gebucht“ in deinen Microsoft-365-Kalender ein, für die nächsten 180 Tage. Übernommen werden nur die Zeiten, keine Titel. Termine, die als „Frei“ markiert oder abgesagt sind, blockieren nicht. Microsoft Bookings bietet diese Zeiten dann nicht mehr an.
        </p>
        <UFormField label="Postfach, in dessen Kalender die Blocker kommen">
          <UInput v-model="settingsForm.mailbox" type="email" :maxlength="190" class="w-full" />
        </UFormField>
        <USwitch v-model="settingsForm.enabled" label="Abgleich an" class="self-end sm:pb-2" />
        <p class="text-xs text-muted sm:col-span-2">
          Die App braucht in Exchange Online das Recht „Application Calendars.ReadWrite“, beschränkt auf dieses Postfach (RBAC für Anwendungen). Ausschalten entfernt alle Blocker beim nächsten Lauf.
        </p>
        <div class="flex flex-wrap gap-2 sm:col-span-2">
          <UButton type="submit" :loading="busy === 'calendar'">
            Speichern
          </UButton>
          <UButton color="neutral" variant="outline" icon="i-lucide-refresh-cw" :loading="busy === 'calendar-sync'" @click="syncNow">
            Jetzt abgleichen
          </UButton>
        </div>
      </form>
    </UCard>

    <UCard id="kalender-quellen">
      <template #header>
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-semibold text-highlighted">
            Gelesene Kalender
          </h2>
          <UButton size="xs" icon="i-lucide-plus" @click="openNew">
            Kalender hinzufügen
          </UButton>
        </div>
      </template>
      <p v-if="data.sources.length === 0" class="text-sm text-muted">
        Noch keiner. Füge z. B. deinen Google-Kalender mit seiner „Geheimen Adresse im iCal-Format“ hinzu.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="s in data.sources" :key="s.id" class="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div class="min-w-0">
            <p class="font-medium">
              {{ s.name }} <span class="text-xs font-normal text-muted">· {{ s.host }}</span>
            </p>
            <p v-if="s.lastError" class="text-xs text-error">
              {{ s.lastError }}
            </p>
            <p class="text-xs text-muted">
              <template v-if="s.lastSyncAt">
                zuletzt abgeglichen {{ time(s.lastSyncAt) }}<template v-if="s.lastCount !== null">
                  · {{ s.lastCount }} Termine gefunden
                </template> · {{ s.blockers }} Blocker
              </template>
              <template v-else>
                noch nicht abgeglichen
              </template>
            </p>
          </div>
          <div class="flex items-center gap-2">
            <UBadge :color="s.enabled ? 'success' : 'neutral'" variant="subtle" :label="s.enabled ? 'An' : 'Aus'" />
            <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-pencil" @click="openEdit(s)">
              Bearbeiten
            </UButton>
          </div>
        </li>
      </ul>
      <div class="mt-3 space-y-1 text-xs text-muted">
        <p><span class="font-medium">Google:</span> Kalender-Einstellungen → dein Kalender → „Kalender integrieren“ → „Geheime Adresse im iCal-Format“.</p>
        <p><span class="font-medium">Outlook (z. B. Arbeitgeber):</span> Outlook im Browser → Einstellungen → Kalender → Geteilte Kalender → „Einen Kalender veröffentlichen“ mit „Kann anzeigen, wann ich beschäftigt bin“, dann den ICS-Link.</p>
        <p>Die Adresse ist geheim wie ein Passwort; das Cockpit speichert sie verschlüsselt und zeigt sie nicht wieder an.</p>
      </div>
    </UCard>

    <UModal v-model:open="formOpen" :title="editId === null ? 'Kalender hinzufügen' : 'Kalender bearbeiten'">
      <template #body>
        <form id="calendar-source" class="space-y-3" @submit.prevent="saveSource">
          <UFormField label="Name" help="Steht im Blocker, z. B. „Blocker: Privat“.">
            <UInput v-model="sourceForm.name" :maxlength="60" placeholder="Privat" class="w-full" />
          </UFormField>
          <UFormField label="Geheime iCal-Adresse" :help="editId === null ? undefined : 'Leer lassen, um die gespeicherte Adresse zu behalten.'">
            <UInput v-model="sourceForm.url" type="password" autocomplete="off" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" class="w-full" />
          </UFormField>
          <USwitch v-if="editId !== null" v-model="sourceForm.enabled" label="Diesen Kalender abgleichen" />
        </form>
      </template>
      <template #footer>
        <div class="flex w-full flex-wrap justify-between gap-2">
          <UButton v-if="editId !== null" color="error" variant="outline" icon="i-lucide-trash-2" :loading="busy === 'source-delete'" @click="removeSource">
            Entfernen
          </UButton>
          <UButton type="submit" form="calendar-source" class="ms-auto" :loading="busy === 'source'">
            Speichern
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
