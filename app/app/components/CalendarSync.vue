<script setup lang="ts">
import type { CalendarSettings, CalendarSourceInfo } from '#shared/types/calendar'

// "Mein Kalender": the user's own calendar sync (server/lib/calendar). The cockpit reads the
// user's other calendars by their secret iCal address and puts a "busy" blocker for each
// appointment into the user's Microsoft 365 calendar, so Microsoft Bookings no longer offers
// those times. The target is always the user's own address from the user administration.
const { data, refresh } = await useFetch<CalendarSettings>('/api/calendar')
const { busy, run } = useAction()
const { time } = useFormat()

// Saved as soon as the switch is flipped; refused (e.g. no e-mail address) shows the stored state again.
const enabled = ref(data.value?.enabled ?? false)
async function toggle(value: boolean | 'indeterminate') {
  enabled.value = value === true
  await run('calendar', () => cockpitSend('PUT', '/api/calendar', { enabled: enabled.value }))
  await refresh()
  enabled.value = data.value?.enabled ?? false
}
async function syncNow() {
  await run('calendar-sync', () => cockpitSend('POST', '/api/calendar/sync'))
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
    ? () => cockpitSend('POST', '/api/calendar/sources', { ...sourceForm })
    : () => cockpitSend('PUT', `/api/calendar/sources/${editId.value}`, { ...sourceForm })
  if (await run('source', request) !== null) {
    formOpen.value = false
    await refresh()
  }
}
// The secret calendar address: the own Microsoft 365 calendar without blockers, for another calendar.
const feedCopied = ref(false)
const confirmFeed = ref<'new' | 'off' | null>(null)
async function newFeed() {
  // Replacing an existing address breaks subscriptions: ask once more.
  if (data.value?.feedUrl && confirmFeed.value !== 'new') {
    confirmFeed.value = 'new'
    return
  }
  confirmFeed.value = null
  if (await run('feed', () => cockpitSend('POST', '/api/calendar/feed')) !== null) await refresh()
}
async function removeFeed() {
  if (confirmFeed.value !== 'off') {
    confirmFeed.value = 'off'
    return
  }
  confirmFeed.value = null
  if (await run('feed-off', () => cockpitSend('DELETE', '/api/calendar/feed')) !== null) await refresh()
}
async function copyFeed() {
  if (!data.value?.feedUrl) return
  try {
    await navigator.clipboard.writeText(data.value.feedUrl)
    feedCopied.value = true
    setTimeout(() => {
      feedCopied.value = false
    }, 2000)
  }
  catch {
    feedCopied.value = false
  }
}

/** Forgets the blockers removed by hand for one calendar; the next sync makes them again. */
async function unhide(source: CalendarSourceInfo) {
  if (await run(`unhide-${source.id}`, () => cockpitSend('POST', `/api/calendar/sources/${source.id}/unhide`)) !== null) await refresh()
}
async function removeSource() {
  if (editId.value === null) return
  if (await run('source-delete', () => cockpitSend('DELETE', `/api/calendar/sources/${editId.value}`)) !== null) {
    formOpen.value = false
    await refresh()
  }
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <UCard id="kalender">
      <div class="space-y-3">
        <p class="text-sm text-muted">
          Das Cockpit liest alle 15 Minuten deine Kalender unten und trägt für jeden Termin einen Blocker „Gebucht“ in deinen Microsoft-365-Kalender ein, für die nächsten 180 Tage. Titel und Beschreibung des Termins stehen im Text des Blockers; die Blocker sind privat, andere sehen nur „Gebucht“. Termine, die als „Frei“ markiert oder abgesagt sind, blockieren nicht. Microsoft Bookings und deine Kollegen sehen diese Zeiten dann als belegt.
        </p>
        <p class="text-sm">
          Blocker kommen in den Kalender von
          <span v-if="data.mailbox" class="font-medium text-highlighted">{{ data.mailbox }}</span>
          <span v-else class="text-error">– für deinen Benutzer ist keine E-Mail-Adresse eingetragen (Benutzerverwaltung)</span>.
        </p>
        <UAlert v-if="data.lastError" color="error" variant="subtle" :title="data.lastError" />
        <div class="flex flex-wrap items-center gap-3">
          <USwitch :model-value="enabled" label="Abgleich an" :disabled="busy === 'calendar'" @update:model-value="toggle" />
          <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-refresh-cw" :loading="busy === 'calendar-sync'" @click="syncNow">
            Jetzt abgleichen
          </UButton>
        </div>
        <p class="text-xs text-muted">
          Ausschalten entfernt alle deine Blocker beim nächsten Lauf. Dein Postfach muss einmalig für das Cockpit freigeschaltet sein („Application Calendars.ReadWrite“ in Exchange Online); das macht ein Admin.
        </p>
      </div>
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
        Noch keiner. Füge z. B. deinen privaten Google-Kalender mit seiner „Geheimen Adresse im iCal-Format“ hinzu.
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
            <p v-if="s.hidden > 0" class="flex flex-wrap items-center gap-2 text-xs text-muted">
              {{ s.hidden === 1 ? '1 Termin bzw. Serie von dir entfernt' : `${s.hidden} Termine bzw. Serien von dir entfernt` }}
              <UButton size="xs" color="neutral" variant="link" class="p-0" :loading="busy === `unhide-${s.id}`" @click="unhide(s)">
                Wieder anzeigen
              </UButton>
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

    <UCard id="kalender-link">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Kalender-Link für andere Kalender
        </h2>
      </template>
      <div class="space-y-3 text-sm">
        <p class="text-muted">
          Eine geheime Adresse mit deinen Terminen aus Microsoft 365, ohne die Blocker. Damit kannst du sie z. B. in deinem privaten Google-Kalender abonnieren, ohne dass dort Termine doppelt stehen.
        </p>
        <template v-if="data?.feedUrl">
          <div class="flex items-center gap-2">
            <UInput :model-value="data?.feedUrl" readonly class="w-full font-mono text-xs" aria-label="Kalender-Link" />
            <UTooltip text="Link kopieren">
              <UButton color="neutral" variant="outline" :icon="feedCopied ? 'i-lucide-check' : 'i-lucide-copy'" aria-label="Kalender-Link kopieren" @click="copyFeed" />
            </UTooltip>
          </div>
          <div class="flex flex-wrap gap-2">
            <UButton size="sm" color="neutral" :variant="confirmFeed === 'new' ? 'solid' : 'outline'" icon="i-lucide-refresh-cw" :loading="busy === 'feed'" @click="newFeed">
              {{ confirmFeed === 'new' ? 'Wirklich neuen Link? Der alte geht dann nicht mehr' : 'Neuen Link erzeugen' }}
            </UButton>
            <UButton size="sm" color="error" :variant="confirmFeed === 'off' ? 'solid' : 'outline'" icon="i-lucide-link-2-off" :loading="busy === 'feed-off'" @click="removeFeed">
              {{ confirmFeed === 'off' ? 'Wirklich abschalten?' : 'Abschalten' }}
            </UButton>
          </div>
        </template>
        <UButton v-else size="sm" icon="i-lucide-link" :loading="busy === 'feed'" @click="newFeed">
          Link erzeugen
        </UButton>
        <div class="space-y-1 text-xs text-muted">
          <p><span class="font-medium">Google:</span> Google Kalender im Browser → links „Weitere Kalender“ → „+“ → „Per URL“ → Link einfügen. Google holt Änderungen nur alle paar Stunden.</p>
          <p>Der Link ist geheim wie ein Passwort: Wer ihn kennt, sieht deine Termine mit Titel, Ort und Text. Bei Verdacht einfach einen neuen erzeugen.</p>
        </div>
      </div>
    </UCard>
  </div>
</template>
