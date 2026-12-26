<script setup lang="ts">
import { type BugReport, bugReportText, KEEP_DONE_DAYS } from '#shared/lib/bugReports'
import { companyName, variantLabel } from '#shared/lib/status'

// Bug reports the clubs' admins forwarded from their apps. They may show names and screenshots
// of members, so they are kept only here and are really deleted.
useHead({ title: 'Fehlermeldungen · Cockpit' })
const { data, refresh } = await useFetch<{ reports: BugReport[] }>('/api/bug-reports')
const { busy, run } = useAction()
const { time } = useFormat()
const toast = useToast()

/** The report whose "Löschen" waits for a second tap. */
const confirmId = ref<number | null>(null)

async function act(key: string, action: () => Promise<unknown>) {
  if (await run(key, action as Parameters<typeof run>[1]) !== null) {
    confirmId.value = null
    await Promise.all([refresh(), refreshNuxtData('nav-badges')])
  }
}

async function copy(report: BugReport) {
  try {
    await navigator.clipboard.writeText(bugReportText(report))
    toast.add({ title: 'Kopiert, ohne Namen der Person. Prüfe den Text auf andere Namen.', color: 'success' })
  }
  catch {
    toast.add({ title: 'Kopieren ist hier nicht möglich.', color: 'error' })
  }
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <PageTitle>
      Fehlermeldungen
    </PageTitle>
    <p class="max-w-2xl text-sm text-muted">
      Meldungen aus den Vereins-Apps, die ein Admin des Vereins an dich weitergeleitet hat. Sie können Namen und Bildschirmfotos enthalten und liegen
      nur auf deinem Server. Erledigte Meldungen werden nach {{ KEEP_DONE_DAYS }} Tagen automatisch gelöscht.
    </p>
    <UCard v-if="data.reports.length === 0">
      <p class="text-sm text-muted">
        Keine Fehlermeldungen.
      </p>
    </UCard>
    <div class="grid gap-4 lg:grid-cols-2">
      <UCard v-for="r in data.reports" :key="r.id">
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h2 class="font-semibold text-highlighted break-words">
                {{ companyName(r.kompanie) }}
              </h2>
              <p class="text-xs text-muted">
                {{ time(r.receivedAt) }}
              </p>
            </div>
            <UBadge :color="r.doneAt === null ? 'warning' : 'success'" variant="subtle" :label="r.doneAt === null ? 'Offen' : 'Erledigt'" />
          </div>
          <p class="whitespace-pre-line break-words text-sm">
            {{ r.description }}
          </p>
          <p v-if="r.expected !== ''" class="whitespace-pre-line break-words rounded-lg bg-elevated/50 p-3 text-sm">
            <span class="text-muted">Erwartet:</span> {{ r.expected }}
          </p>
          <a v-if="r.hasScreenshot" :href="`/api/bug-reports/${r.id}/screenshot`" target="_blank" class="block w-fit">
            <img :src="`/api/bug-reports/${r.id}/screenshot`" alt="Bildschirmfoto zur Meldung" loading="lazy" class="max-h-64 max-w-full rounded border border-default object-contain">
          </a>
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt class="text-muted">
              Von
            </dt>
            <dd class="min-w-0 break-words">
              {{ r.name ?? 'Name nicht mitgeschickt' }} ({{ r.role }})
            </dd>
            <dt class="text-muted">
              App
            </dt>
            <dd class="min-w-0 break-words">
              {{ r.version }}, {{ variantLabel(r.variant) }}
            </dd>
            <template v-if="r.page !== ''">
              <dt class="text-muted">
                Seite
              </dt>
              <dd class="min-w-0 break-all">
                {{ r.page }}
              </dd>
            </template>
            <template v-if="r.userAgent !== ''">
              <dt class="text-muted">
                Gerät
              </dt>
              <dd class="min-w-0 break-words">
                {{ r.userAgent }}
              </dd>
            </template>
            <template v-if="r.lastError !== null">
              <dt class="text-muted">
                Letzter Fehler
              </dt>
              <dd class="min-w-0 break-words">
                {{ r.lastError }}
              </dd>
            </template>
          </dl>
          <div class="flex flex-wrap gap-2 border-t border-default pt-3">
            <UButton
              v-if="r.doneAt === null" icon="i-lucide-check" label="Erledigt" :loading="busy === `done-${r.id}`"
              @click="act(`done-${r.id}`, () => cockpitPost(`/api/bug-reports/${r.id}/done`))"
            />
            <UButton
              v-else color="neutral" variant="outline" label="Wieder öffnen" :loading="busy === `reopen-${r.id}`"
              @click="act(`reopen-${r.id}`, () => cockpitPost(`/api/bug-reports/${r.id}/reopen`))"
            />
            <UButton color="neutral" variant="outline" icon="i-lucide-copy" label="Text kopieren" @click="copy(r)" />
            <UButton v-if="confirmId !== r.id" color="neutral" variant="ghost" icon="i-lucide-trash-2" label="Löschen" @click="confirmId = r.id" />
            <UButton
              v-else color="error" icon="i-lucide-trash-2" label="Endgültig löschen" :loading="busy === `delete-${r.id}`"
              @click="act(`delete-${r.id}`, () => cockpitSend('DELETE', `/api/bug-reports/${r.id}`))"
            />
          </div>
        </div>
      </UCard>
    </div>
  </div>
</template>
