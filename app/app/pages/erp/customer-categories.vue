<script setup lang="ts">
import type { CustomerCategory } from '#shared/types/erp'

// Customer categories (Kundenkategorien), e.g. "Privat", "Verein", "Firma". A customer gets one
// on its page; an article's price list can then have a price per category, which the forms
// propose for every customer of that category (a customer's own price still comes first).
useHead({ title: 'Kundenkategorien · Cockpit' })
type Row = CustomerCategory & { customers: number }
const { data, refresh } = await useFetch<{ categories: Row[] }>('/api/erp/customer-categories')
const { busy, run } = useAction()

const showArchived = ref(false)
const list = computed(() => (data.value?.categories ?? []).filter(c => showArchived.value || !c.archived))

const form = reactive({ id: null as number | null, name: '' })
const formOpen = ref(false)
const formError = ref<string | null>(null)

// An existing category saves itself shortly after each change; a new one has the "Anlegen" button.
const auto = useAutoSave({
  values: () => ({ ...form }),
  save: async () => {
    await cockpitSend('PUT', `/api/erp/customer-categories/${form.id}`, { name: form.name })
  },
  saved: refresh,
  enabled: () => formOpen.value && form.id !== null,
})

async function edit(c?: Row) {
  // Save the one open so far before showing another.
  if (!await auto.flush()) return
  formError.value = null
  Object.assign(form, c ? { id: c.id, name: c.name } : { id: null, name: '' })
  auto.reset()
  formOpen.value = true
}
async function close() {
  if (await auto.flush()) formOpen.value = false
}

async function create() {
  if (form.id !== null) {
    await auto.flush()
    return
  }
  formError.value = null
  busy.value = 'save'
  try {
    const result = await cockpitSend<{ message: string }>('POST', '/api/erp/customer-categories', { name: form.name })
    useNotice().ok(result.message)
    formOpen.value = false
    await refresh()
  }
  catch (e) {
    formError.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}

async function archive(c: Row) {
  if (await run(`archive-${c.id}`, () => cockpitPost(`/api/erp/customer-categories/${c.id}/archive`, { archived: !c.archived })) !== null) await refresh()
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Kundenkategorien
      </PageTitle>
      <UButton icon="i-lucide-plus" @click="edit()">
        Neue Kategorie
      </UButton>
    </div>
    <p class="max-w-2xl text-sm text-muted">
      Mit Kategorien wie „Privat“ oder „Verein“ kannst du in der Preisliste eines Artikels einen Preis für alle Kunden einer Kategorie festlegen.
      Die Kategorie wählst du auf der Seite des Kunden. Beim Übernehmen eines Artikels gilt: Kundenpreis vor Kategoriepreis vor Preis für alle vor Artikelpreis.
    </p>
    <USwitch v-model="showArchived" label="Archivierte zeigen" />

    <UCard>
      <p v-if="list.length === 0" class="text-sm text-muted">
        Noch keine Kundenkategorien.
      </p>
      <ul v-else class="divide-y divide-default">
        <li v-for="c in list" :key="c.id" class="flex flex-wrap items-center justify-between gap-2 py-2" :class="c.archived ? 'opacity-60' : ''">
          <div class="min-w-0">
            <p class="font-medium text-highlighted">
              {{ c.name }}
              <UBadge v-if="c.archived" color="neutral" variant="subtle" label="archiviert" class="ml-1 align-middle" />
            </p>
            <p class="text-xs text-muted">
              {{ c.customers === 1 ? '1 Kunde' : `${c.customers} Kunden` }}
            </p>
          </div>
          <div class="flex gap-1">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="`${c.name} umbenennen`" @click="edit(c)" />
            <UButton
              size="xs" color="neutral" variant="ghost" :icon="c.archived ? 'i-lucide-archive-restore' : 'i-lucide-archive'"
              :aria-label="c.archived ? `${c.name} wieder aktivieren` : `${c.name} archivieren`" :loading="busy === `archive-${c.id}`" @click="archive(c)" />
          </div>
        </li>
      </ul>
    </UCard>

    <UCard v-if="formOpen" class="max-w-2xl">
      <template #header>
        <h2 class="font-semibold text-highlighted">
          {{ form.id === null ? 'Neue Kundenkategorie' : 'Kundenkategorie umbenennen' }}
        </h2>
      </template>
      <form class="space-y-3" @submit.prevent="create">
        <UAlert v-if="formError" color="error" variant="subtle" :title="formError" role="alert" />
        <UFormField label="Name" required help="Nur für dich, z. B. „Privat“, „Verein“ oder „Firma“.">
          <UInput v-model="form.name" :maxlength="100" class="w-full" />
        </UFormField>
        <p class="text-xs text-muted">
          Archivierte Kategorien bietet das ERP nicht mehr an; Kunden und Preise, die sie schon haben, behalten sie.
        </p>
        <div v-if="form.id === null" class="flex gap-2">
          <UButton type="submit" :loading="busy === 'save'">
            Anlegen
          </UButton>
          <UButton color="neutral" variant="ghost" @click="formOpen = false">
            Abbrechen
          </UButton>
        </div>
        <div v-else class="flex flex-wrap items-center justify-between gap-2">
          <AutoSaveStatus :auto="auto" />
          <UButton color="neutral" variant="outline" @click="close">
            Fertig
          </UButton>
        </div>
      </form>
    </UCard>
  </div>
</template>
