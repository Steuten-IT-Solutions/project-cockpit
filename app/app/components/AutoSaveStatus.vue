<script setup lang="ts">
import type { AutoSave } from '~/composables/useAutoSave'

// The small line that replaces the "Speichern" button: says whether the last change is
// saved, is being saved or was refused (with the server's reason).
const props = defineProps<{ auto: AutoSave }>()
const state = computed(() => props.auto.state.value)
const error = computed(() => props.auto.error.value)
const at = computed(() => {
  const d = props.auto.savedAt.value
  return d === null ? null : d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
})
</script>

<template>
  <div aria-live="polite" class="text-sm">
    <p v-if="state === 'error'" class="flex items-start gap-1.5 text-error" role="alert">
      <UIcon name="i-lucide-circle-alert" class="mt-0.5 size-4 shrink-0" />
      <span>Nicht gespeichert: {{ error }}</span>
    </p>
    <p v-else-if="state === 'pending' || state === 'saving'" class="flex items-center gap-1.5 text-muted">
      <UIcon name="i-lucide-loader-circle" class="size-4 shrink-0 animate-spin" />
      <span>Wird gespeichert …</span>
    </p>
    <p v-else class="flex items-center gap-1.5 text-muted">
      <UIcon name="i-lucide-check" class="size-4 shrink-0 text-success" />
      <span>{{ at ? `Gespeichert um ${at} Uhr` : 'Änderungen werden automatisch gespeichert' }}</span>
    </p>
  </div>
</template>
