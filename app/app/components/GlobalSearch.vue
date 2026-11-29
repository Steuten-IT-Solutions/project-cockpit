<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { pagesFor, SEARCH_GROUPS, searchPages, type SearchHit, type SearchKind } from '#shared/lib/search'

// The global search window. It is placed once in the layout; SearchField (top bar, start page)
// and the "Suche" tab on phones open it, and so do Ctrl+K (⌘K on a Mac) and "/". Pages and
// settings are found in the browser at once; records (customers, invoices, incoming
// invoices …) come from /api/erp/search a moment after typing stops, so not every keystroke
// asks the server.
const open = useSearchWindow()
// "Back" on the phone closes the window instead of leaving the page underneath.
const { leaveTo } = useBackCloses(open)
const term = ref('')
const records = ref<SearchHit[]>([])
const loading = ref(false)
const failed = ref(false)

defineShortcuts({
  meta_k: { usingInput: true, handler: () => { open.value = !open.value } },
  '/': () => { open.value = true },
})

let timer: ReturnType<typeof setTimeout> | undefined
// Counts the requests, so an older, slower answer cannot overwrite a newer one.
let request = 0
watch(term, (value) => {
  clearTimeout(timer)
  if (value.trim() === '') {
    records.value = []
    loading.value = false
    return
  }
  loading.value = true
  timer = setTimeout(async () => {
    const mine = ++request
    try {
      const result = await $fetch<{ hits: SearchHit[] }>('/api/erp/search', { query: { q: value } })
      if (mine !== request) return
      records.value = result.hits
      failed.value = false
    }
    catch {
      if (mine !== request) return
      records.value = []
      failed.value = true
    }
    finally {
      if (mine === request) loading.value = false
    }
  }, 250)
})
// A fresh start each time the window opens.
watch(open, (now) => {
  if (!now) term.value = ''
})

/**
 * Scrolls to the #anchor of a link (a card of the settings) once it is drawn. The router's own
 * scrolling can come too early: the settings first switch to the tab, then draw the card.
 */
function scrollToAnchor(to: string) {
  const id = to.split('#')[1]
  if (id === undefined || id === '') return
  let tries = 0
  const attempt = () => {
    const target = document.getElementById(id)
    if (target !== null) target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    else if (++tries < 20) setTimeout(attempt, 100)
  }
  nextTick(attempt)
}

function item(hit: SearchHit): CommandPaletteItem {
  return {
    label: hit.title,
    suffix: hit.detail,
    icon: SEARCH_GROUPS[hit.kind].icon,
    onSelect: async () => {
      await leaveTo(hit.to)
      scrollToAnchor(hit.to)
    },
  }
}

// Without a query: the ERP's pages as shortcuts. With one: pages and settings first, then the
// records, grouped by kind in the order of SEARCH_GROUPS.
const access = useAccess()
const groups = computed((): CommandPaletteGroup<CommandPaletteItem>[] => {
  const q = term.value.trim()
  // Only pages the user's roles open; the server filters the records the same way.
  const roles = access.roles.value
  const hits = q === '' ? pagesFor(roles).filter(p => p.kind === 'page' && p.to.startsWith('/erp')) : [...searchPages(q, roles), ...records.value]
  const byKind = new Map<SearchKind, SearchHit[]>()
  for (const hit of hits) byKind.set(hit.kind, [...(byKind.get(hit.kind) ?? []), hit])
  const result: CommandPaletteGroup<CommandPaletteItem>[] = (Object.keys(SEARCH_GROUPS) as SearchKind[])
    .filter(kind => byKind.has(kind))
    .map(kind => ({ id: kind, label: q === '' ? 'Schnellzugriff' : SEARCH_GROUPS[kind].label, ignoreFilter: true, items: byKind.get(kind)!.map(item) }))
  if (failed.value && q !== '') {
    result.push({ id: 'error', label: 'Fehler', ignoreFilter: true, items: [{ label: 'Die Belege konnten gerade nicht durchsucht werden. Versuch es gleich noch mal.', suffix: '', icon: 'i-lucide-triangle-alert', disabled: true, onSelect: () => {} }] })
  }
  return result
})
</script>

<template>
  <UModal v-model:open="open" title="Suchen" description="Belege, Kunden, Seiten und Einstellungen im Cockpit" :ui="{ content: 'sm:max-w-2xl' }">
    <template #content>
      <UCommandPalette
        v-model:search-term="term"
        :groups="groups"
        :loading="loading"
        placeholder="Rechnung, Kunde, Betrag, Einstellung …"
        close
        class="h-[70vh] sm:h-96"
        @update:open="open = $event"
      >
        <template #empty>
          <p class="py-6 text-center text-sm text-muted">
            {{ loading ? 'Suche läuft …' : 'Nichts gefunden. Alle Wörter müssen vorkommen, z. B. „muster 2026“ oder „hosting 119“.' }}
          </p>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
