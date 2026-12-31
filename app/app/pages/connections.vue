<script setup lang="ts">
// "Verbundene Apps": programs such as Claude that the user allowed to read the ERP through the
// MCP server (/mcp). Each one can be disconnected; its tokens stop working at once.
useHead({ title: 'Verbundene Apps · Cockpit' })

interface Connection { id: number, clientName: string, scope: string, createdAt: string, lastUsedAt: string | null }

/** The rights of a connection in words; erp:draft and erp:catalog are ticked on the consent page. */
function rights(scope: string): string {
  const scopes = scope.split(' ')
  return ['lesen', scopes.includes('erp:draft') ? 'Entwürfe anlegen' : null, scopes.includes('erp:catalog') ? 'Artikel pflegen' : null].filter(v => v).join(', ')
}

const { data, refresh } = await useFetch<{ connections: Connection[] }>('/api/connections')
const { time } = useFormat()
const busy = ref<number | null>(null)
const error = ref<string | null>(null)

async function revoke(id: number) {
  busy.value = id
  error.value = null
  try {
    await cockpitPost(`/api/connections/${id}/revoke`)
    await refresh()
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-2xl font-semibold text-highlighted">
      Verbundene Apps
    </h1>
    <p class="text-sm text-muted">
      Diese Programme dürfen über den MCP-Server die Daten des ERP mit deinen Rechten lesen und, wenn du es beim Verbinden erlaubt hast, Entwürfe anlegen, Eingangsrechnungen erfassen und berichtigen und Artikel pflegen. Neu verbindest du Claude unter
      Einstellungen → Connectors mit der Adresse <code class="text-highlighted">{{ useRequestURL().origin }}/mcp</code>.
    </p>
    <UAlert v-if="error" color="error" variant="subtle" :title="error" />
    <p v-if="data && data.connections.length === 0" class="text-sm text-muted">
      Keine Verbindungen.
    </p>
    <ul v-else class="space-y-2">
      <li v-for="c in data?.connections ?? []" :key="c.id" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-default bg-elevated/40 px-4 py-3">
        <div class="min-w-0">
          <p class="font-medium text-highlighted">
            {{ c.clientName }}
          </p>
          <p class="text-xs text-muted">
            Verbunden am {{ time(c.createdAt) }} Uhr · zuletzt genutzt {{ c.lastUsedAt ? `${time(c.lastUsedAt)} Uhr` : 'noch nie' }} · Recht: {{ rights(c.scope) }}
          </p>
        </div>
        <UButton color="error" variant="outline" size="sm" :loading="busy === c.id" @click="revoke(c.id)">
          Trennen
        </UButton>
      </li>
    </ul>
  </div>
</template>
