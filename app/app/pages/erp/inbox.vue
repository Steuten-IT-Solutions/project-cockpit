<script setup lang="ts">
import type { DropResult } from '#shared/types/erp'

// The Ablage: one place to drop any file. The server recognizes each one by its content and
// hands it to its part of the ERP (server/lib/erp/drop.ts): bank statements to "Kontoauszüge",
// transfer confirmations to the tax office to "Umsatzsteuer", e-invoices straight into
// "Eingangsrechnungen", other invoices and receipts into its list of files to enter.
// Files come from the picker, by drag and drop, from the camera, or from the phone's "Teilen"
// menu (public/sw.js keeps them for a moment and opens this page with ?shared=1).
useHead({ title: 'Ablage · Cockpit' })
const route = useRoute()

/** One dropped file and what became of it; the list shows them newest first. */
interface Item {
  key: number
  file: File
  state: 'waiting' | 'busy' | 'done' | 'step' | 'error'
  result: DropResult | null
  error: string | null
}
const items = ref<Item[]>([])
let nextKey = 0
const dragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const cameraInput = ref<HTMLInputElement | null>(null)

const AREA: Record<DropResult['area'], { label: string, icon: string }> = {
  incoming: { label: 'Eingangsrechnungen', icon: 'i-lucide-inbox' },
  bank: { label: 'Kontoauszüge', icon: 'i-lucide-landmark' },
  vat: { label: 'Umsatzsteuer', icon: 'i-lucide-landmark' },
}

function add(files: Iterable<File>) {
  for (const file of files) items.value.unshift({ key: nextKey++, file, state: 'waiting', result: null, error: null })
  void work()
}

// One file after the other: the server reads PDFs and photos (OCR), which takes a moment, and
// two copies of the same file must not race each other.
let working = false
async function work() {
  if (working) return
  working = true
  try {
    for (let item = next(); item !== undefined; item = next()) await send(item)
  }
  finally {
    working = false
  }
}
const next = () => [...items.value].reverse().find(i => i.state === 'waiting')

async function send(item: Item, paidFrom?: 'business' | 'private') {
  item.state = 'busy'
  item.error = null
  const body = new FormData()
  body.append('file', item.file)
  if (paidFrom !== undefined) body.append('paidFrom', paidFrom)
  try {
    item.result = await $fetch<DropResult>('/api/erp/inbox', { method: 'POST', body, headers: { 'X-CSRF-Token': useCockpitSession().value?.csrf ?? '' } })
    item.state = item.result.done || item.result.next === 'incoming-enter' ? 'done' : 'step'
  }
  catch (e) {
    item.state = 'error'
    item.error = errorMessage(e)
  }
}

function picked(event: Event) {
  const input = event.target as HTMLInputElement
  add(Array.from(input.files ?? []))
  input.value = ''
}
function dropped(event: DragEvent) {
  dragging.value = false
  add(Array.from(event.dataTransfer?.files ?? []))
}

// The phone's "Teilen" menu: the service worker kept the shared files in a cache of its own.
const SHARE_CACHE = 'cockpit-share'
onMounted(async () => {
  if (route.query.shared === undefined || typeof caches === 'undefined') return
  const cache = await caches.open(SHARE_CACHE)
  const files: File[] = []
  for (const request of await cache.keys()) {
    const response = await cache.match(request)
    if (response === undefined) continue
    const name = decodeURIComponent(response.headers.get('x-file-name') ?? '') || 'datei'
    files.push(new File([await response.blob()], name, { type: response.headers.get('content-type') ?? '' }))
  }
  await caches.delete(SHARE_CACHE)
  await navigateTo({ query: {} }, { replace: true })
  if (files.length > 0) add(files)
})

const ICON: Record<Item['state'], string> = {
  waiting: 'i-lucide-clock', busy: 'i-lucide-loader-circle', done: 'i-lucide-circle-check', step: 'i-lucide-circle-arrow-right', error: 'i-lucide-circle-alert',
}
const COLOR: Record<Item['state'], string> = {
  waiting: 'text-muted', busy: 'text-muted animate-spin', done: 'text-success', step: 'text-primary', error: 'text-error',
}
function linkLabel(r: DropResult): string {
  if (r.next === 'incoming-enter') return 'Jetzt erfassen'
  if (r.next === 'bank-assign') return 'Zuordnen'
  return `Zu ${AREA[r.area].label}`
}
async function follow(item: Item) {
  const r = item.result
  if (r === null || r.link === null) return
  // A private statement is not stored, so the file itself goes along to its page.
  if (r.next === 'bank-assign') await handOver('/erp/bank', item.file)
  else await navigateTo(r.link)
}
const clearDone = () => {
  items.value = items.value.filter(i => i.state !== 'done')
}
const hasDone = computed(() => items.value.some(i => i.state === 'done'))
</script>

<template>
  <div class="space-y-4">
    <PageTitle>
      Ablage
    </PageTitle>
    <UCard>
      <label
        class="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-10 text-center transition"
        :class="dragging ? 'border-primary bg-primary/10' : 'border-default hover:border-primary/60 hover:bg-elevated/40'"
        @dragover.prevent="dragging = true"
        @dragenter.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="dropped"
      >
        <UIcon name="i-lucide-folder-input" class="size-10 text-primary" />
        <span class="font-medium text-highlighted">Dateien hierher ziehen oder tippen zum Auswählen</span>
        <span class="text-sm text-muted">Mehrere auf einmal gehen auch. Das ERP erkennt jede Datei und legt sie an der richtigen Stelle ab.</span>
        <input ref="fileInput" type="file" multiple class="sr-only" aria-label="Dateien wählen" @change="picked">
      </label>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton icon="i-lucide-upload" @click="fileInput?.click()">
          Dateien wählen
        </UButton>
        <UButton color="neutral" variant="outline" icon="i-lucide-camera" @click="cameraInput?.click()">
          Foto aufnehmen
        </UButton>
        <input ref="cameraInput" type="file" accept="image/*" capture="environment" class="sr-only" aria-label="Foto aufnehmen" @change="picked">
      </div>
    </UCard>

    <UCard v-if="items.length > 0">
      <template #header>
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-semibold text-highlighted">
            Abgelegt
          </h2>
          <UButton v-if="hasDone" size="xs" color="neutral" variant="ghost" @click="clearDone">
            Erledigte ausblenden
          </UButton>
        </div>
      </template>
      <ul class="divide-y divide-default">
        <li v-for="item in items" :key="item.key" class="flex gap-3 py-3">
          <UIcon :name="ICON[item.state]" class="mt-0.5 size-5 shrink-0" :class="COLOR[item.state]" />
          <div class="min-w-0 flex-1 space-y-1 text-sm">
            <p class="flex flex-wrap items-center gap-2">
              <strong class="min-w-0 truncate text-highlighted">{{ item.file.name }}</strong>
              <UBadge v-if="item.result" color="neutral" variant="subtle" size="sm" :icon="AREA[item.result.area].icon" :label="AREA[item.result.area].label" />
            </p>
            <p v-if="item.state === 'waiting'" class="text-muted">
              Wartet …
            </p>
            <p v-else-if="item.state === 'busy'" class="text-muted">
              Wird erkannt und verarbeitet …
            </p>
            <p v-else-if="item.state === 'error'" class="text-error" role="alert">
              {{ item.error }}
            </p>
            <p v-else-if="item.result" :class="item.state === 'step' ? 'text-highlighted' : 'text-muted'">
              {{ item.result.message }}
            </p>
            <div v-if="item.result && (item.state === 'done' || item.state === 'step')" class="flex flex-wrap gap-2 pt-1">
              <template v-if="item.result.next === 'vat-account'">
                <UButton size="xs" @click="send(item, 'business')">
                  Geschäftskonto
                </UButton>
                <UButton size="xs" color="neutral" variant="outline" @click="send(item, 'private')">
                  Privatkonto (Einlage)
                </UButton>
              </template>
              <UButton v-else-if="item.result.link" size="xs" :color="item.result.done ? 'neutral' : 'primary'" :variant="item.result.done ? 'outline' : 'solid'" trailing-icon="i-lucide-arrow-right" @click="follow(item)">
                {{ linkLabel(item.result) }}
              </UButton>
            </div>
            <UButton v-if="item.state === 'error'" size="xs" color="neutral" variant="ghost" icon="i-lucide-x" class="px-0" @click="items = items.filter(i => i !== item)">
              Entfernen
            </UButton>
          </div>
        </li>
      </ul>
    </UCard>

    <UCard>
      <template #header>
        <h2 class="font-semibold text-highlighted">
          Was erkannt wird
        </h2>
      </template>
      <ul class="space-y-2 text-sm text-muted">
        <li><strong class="text-highlighted">E-Rechnungen</strong> (ZUGFeRD-PDF, XRechnung im CII-Format) werden sofort als Eingangsrechnung erfasst.</li>
        <li><strong class="text-highlighted">Andere Rechnungen und Belege</strong> (PDF, Foto) warten unter Eingangsrechnungen; beim Erfassen schlägt das ERP die Angaben aus dem Text vor.</li>
        <li><strong class="text-highlighted">Kontoauszüge</strong> (CAMT als XML oder ZIP, Revolut als CSV oder Excel): Das Geschäftskonto wird sofort eingelesen, beim Privatkonto ordnest du die Abbuchungen zu.</li>
        <li><strong class="text-highlighted">Überweisungen ans Finanzamt</strong> mit dem Verwendungszweck „… Umsatzsteuer MM/JJJJ“ werden als Zahlung der Umsatzsteuer vermerkt.</li>
        <li>Auf dem Android-Handy kannst du Dateien auch über <strong class="text-highlighted">Teilen → Steuten IT Solutions</strong> hierher schicken, wenn die App installiert ist.</li>
      </ul>
    </UCard>
  </div>
</template>
