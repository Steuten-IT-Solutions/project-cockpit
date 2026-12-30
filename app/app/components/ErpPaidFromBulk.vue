<script setup lang="ts">
import { day, euro } from '#shared/lib/erp'

// Paid invoices where nobody said which account paid them: tick some (or a whole supplier) and
// say it once for all of them. Private money is a deposit (Einlage) in the EÜR, so the ERP asks
// instead of guessing.
interface Unknown { id: number, supplierName: string, number: string, description: string | null, kind: string, paidOn: string, paidCents: number }
const props = defineProps<{ invoices: Unknown[] }>()
const emit = defineEmits<{ saved: [] }>()
const { busy, run } = useAction()

const chosen = ref<Set<number>>(new Set())
// After saving, the filled-in ones leave the list; what is no longer in it must not stay ticked.
watch(() => props.invoices, (list) => {
  const ids = new Set(list.map(i => i.id))
  chosen.value = new Set([...chosen.value].filter(id => ids.has(id)))
})
const groups = computed(() => {
  const map = new Map<string, Unknown[]>()
  for (const i of props.invoices) map.set(i.supplierName, [...(map.get(i.supplierName) ?? []), i])
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, 'de')).map(([name, list]) => ({ name, list }))
})
const signed = (i: Unknown) => i.kind === 'credit' ? -i.paidCents : i.paidCents
const sum = (list: Unknown[]) => list.reduce((s, i) => s + signed(i), 0)
/** All ticked: true, none: false, some: 'indeterminate' (the checkbox shows a dash). */
function state(list: Unknown[]): boolean | 'indeterminate' {
  const n = list.filter(i => chosen.value.has(i.id)).length
  return n === 0 ? false : n === list.length ? true : 'indeterminate'
}
function toggle(list: Unknown[], on: boolean) {
  const next = new Set(chosen.value)
  for (const i of list) {
    if (on) next.add(i.id)
    else next.delete(i.id)
  }
  chosen.value = next
}
async function save(paidFrom: 'business' | 'private') {
  if (await run(paidFrom, () => cockpitPost('/api/erp/euer/paid-from', { ids: [...chosen.value], paidFrom })) !== null) emit('saved')
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default pb-2 text-sm">
      <UCheckbox :model-value="state(invoices)" :label="`Alle ${invoices.length}`" @update:model-value="toggle(invoices, $event === true)" />
      <span class="text-muted">{{ chosen.size }} gewählt · {{ euro(sum(invoices.filter(i => chosen.has(i.id)))) }}</span>
    </div>
    <details v-for="g in groups" :key="g.name" class="group text-sm">
      <summary class="flex cursor-pointer items-center justify-between gap-2 py-1">
        <span class="flex min-w-0 items-center gap-2">
          <!-- The tick must not open or close the list it sits in. -->
          <span @click.stop><UCheckbox :model-value="state(g.list)" :aria-label="`Alle von ${g.name}`" @update:model-value="toggle(g.list, $event === true)" /></span>
          <span class="truncate font-medium text-highlighted">{{ g.name }}</span>
          <span class="shrink-0 text-muted">({{ g.list.length }})</span>
          <UIcon name="i-lucide-chevron-right" class="size-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
        </span>
        <span class="shrink-0 tabular-nums">{{ euro(sum(g.list)) }}</span>
      </summary>
      <ul class="ml-6 divide-y divide-default">
        <li v-for="i in g.list" :key="i.id" class="flex items-center justify-between gap-2 py-1">
          <UCheckbox :model-value="chosen.has(i.id)" :label="`${day(i.paidOn)} · ${i.number}${i.kind === 'credit' ? ' (Gutschrift)' : ''}`" :description="i.description ?? undefined" @update:model-value="toggle([i], $event === true)" />
          <span class="shrink-0 tabular-nums">{{ euro(signed(i)) }}</span>
        </li>
      </ul>
    </details>
    <div class="flex flex-wrap gap-2">
      <UButton icon="i-lucide-user" :disabled="chosen.size === 0" :loading="busy === 'private'" @click="save('private')">
        Privatkonto
      </UButton>
      <UButton color="neutral" variant="outline" icon="i-lucide-landmark" :disabled="chosen.size === 0" :loading="busy === 'business'" @click="save('business')">
        Geschäftskonto
      </UButton>
    </div>
  </div>
</template>
