<script setup lang="ts">
import { day } from '#shared/lib/erp'

// Older invoices only name the supplier. The server reads their documents again and suggests what
// was bought; here one checks the suggestions and saves them together. Nothing is stored before.
interface Suggestion { id: number, supplierName: string, number: string, issueDate: string, kind: string, description: string | null }
defineProps<{ count: number }>()
const emit = defineEmits<{ saved: [] }>()
const { busy, run } = useAction()

const list = ref<(Suggestion & { text: string })[] | null>(null)
const more = ref(false)
async function load() {
  const result = await run('load', () => $fetch<{ list: Suggestion[], more: boolean }>('/api/erp/incoming/descriptions'))
  if (result === null) return
  list.value = result.list.map(i => ({ ...i, text: i.description ?? '' }))
  more.value = result.more
}
const filled = computed(() => (list.value ?? []).filter(i => i.text.trim() !== ''))
async function save() {
  const invoices = filled.value.map(i => ({ id: i.id, description: i.text }))
  if (await run('save', () => cockpitPost('/api/erp/incoming/descriptions', { invoices })) === null) return
  list.value = null
  emit('saved')
}
</script>

<template>
  <UCard>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm">
        Bei {{ count === 1 ? 'einer Rechnung' : `${count} Rechnungen` }} steht noch nicht, was gekauft wurde.
      </p>
      <UButton v-if="list === null" size="sm" color="neutral" variant="outline" icon="i-lucide-wand-sparkles" :loading="busy === 'load'" @click="load">
        Vorschläge aus den Belegen
      </UButton>
      <UButton v-else size="sm" color="neutral" variant="ghost" @click="list = null">
        Schließen
      </UButton>
    </div>
    <form v-if="list !== null" class="mt-3 space-y-3" @submit.prevent="save">
      <p class="text-xs text-muted">
        Bitte prüfe die Vorschläge und ändere, was nicht passt. Leere Felder werden nicht gespeichert.{{ more ? ' Weitere Rechnungen folgen nach dem Speichern.' : '' }}
      </p>
      <ul class="divide-y divide-default">
        <li v-for="i in list" :key="i.id" class="grid items-center gap-1 py-2 text-sm sm:grid-cols-2 sm:gap-3">
          <span class="min-w-0">
            <NuxtLink :to="`/erp/incoming-invoice?id=${i.id}`" class="font-medium text-primary hover:underline">{{ i.supplierName }}</NuxtLink>
            <span class="block text-xs text-muted">{{ day(i.issueDate) }} · {{ i.number }}{{ i.kind === 'credit' ? ' (Gutschrift)' : '' }}</span>
          </span>
          <UInput v-model="i.text" :maxlength="200" placeholder="nicht erkannt" class="w-full" :aria-label="`Was wurde gekauft: ${i.supplierName} ${i.number}`" />
        </li>
      </ul>
      <UButton type="submit" icon="i-lucide-check" :disabled="filled.length === 0" :loading="busy === 'save'">
        {{ filled.length }} übernehmen
      </UButton>
    </form>
  </UCard>
</template>
