<script setup lang="ts">
import { day } from '#shared/lib/erp'
import { UNLIMITED } from '#shared/lib/maintenance'
import { type KeyState, keyState, type Offer, OFFERS, suggestSlug, type UpdateKey } from '#shared/lib/updateKeys'

// Update keys of the company apps: each company gets new versions only with its key. The maintenance
// contract chosen here decides until when; blocking stops them at once. The apps themselves keep running.
useHead({ title: 'Update-Schlüssel · Cockpit' })
interface Page {
  keys: UpdateKey[]
  contracts: { id: number, name: string, customerName: string, repo: string | null }[]
  published: { early: string | null, stable: string | null, receivedAt: string } | null
  org: string | null
  today: string
}
const { data, refresh } = await useFetch<Page>('/api/erp/update-keys')
const { busy, run } = useAction()
const { time } = useFormat()

const NONE = 'none'
const STATES: Record<KeyState, { label: string, tone: 'ok' | 'warn' | 'fail' }> = {
  active: { label: 'aktiv', tone: 'ok' },
  ended: { label: 'Wartung abgelaufen', tone: 'warn' },
  no_contract: { label: 'kein Wartungsvertrag', tone: 'warn' },
  blocked: { label: 'gesperrt', tone: 'fail' },
}
const state = (k: UpdateKey) => STATES[keyState(k, data.value?.today ?? '')]

function contractText(k: UpdateKey): string {
  if (k.contract === null) return 'Ohne Wartungsvertrag bekommt die App keine Updates.'
  const until = k.contract.until === UNLIMITED ? 'unbefristet' : `bis ${day(k.contract.until)}${k.contract.renewal === null ? '' : ', verlängert sich'}`
  return `${k.subscriptionName} (${k.customerName}), ${until}`
}

// The form creates a key or changes one; the identity ("Kennung") is fixed once it exists.
const formOpen = ref(false)
const editId = ref<number | null>(null)
const empty = () => ({ name: '', slug: '', subscriptionId: NONE, offer: NONE, note: '' })
const form = reactive(empty())
const formError = ref<string | null>(null)
const contractItems = computed(() => {
  const taken = new Set((data.value?.keys ?? []).filter(k => k.id !== editId.value).map(k => k.subscriptionId))
  return [{ value: NONE, label: '– noch keiner –' },
    ...(data.value?.contracts ?? []).filter(c => !taken.has(c.id)).map(c => ({ value: String(c.id), label: `${c.customerName}: ${c.name}` }))]
})
const offerItems = [{ value: NONE, label: 'Keine Angabe' }, ...Object.entries(OFFERS).map(([value, label]) => ({ value, label }))]
/** The company's own repository gives the identity, as so far in its status reports. */
const repo = computed(() => {
  const found = data.value?.contracts.find(c => String(c.id) === form.subscriptionId)?.repo ?? null
  return found !== null && found.toLowerCase().startsWith(`${data.value?.org?.toLowerCase()}/`) ? found : null
})
const slug = computed(() => (form.slug.trim() === '' ? suggestSlug(form.name) : form.slug.trim()))

function open(k?: UpdateKey) {
  Object.assign(form, k
    ? { name: k.name, slug: '', subscriptionId: k.subscriptionId === null ? NONE : String(k.subscriptionId), offer: k.offer ?? NONE, note: k.note ?? '' }
    : empty())
  editId.value = k?.id ?? null
  formError.value = null
  formOpen.value = true
}

/** The key last asked for; it stays hidden until then and disappears with the page. */
const shown = ref<{ id: number, key: string } | null>(null)
const copied = ref(false)
watch(shown, () => {
  copied.value = false
})
async function copy() {
  if (shown.value === null) return
  try {
    await navigator.clipboard.writeText(shown.value.key)
    copied.value = true
  }
  catch {
    useNotice().fail(new Error('Kopieren ging nicht. Bitte den Schlüssel markieren.'))
  }
}

async function save() {
  formError.value = null
  busy.value = 'save'
  const body = {
    name: form.name, slug: slug.value, note: form.note,
    subscriptionId: form.subscriptionId === NONE ? null : Number(form.subscriptionId), offer: form.offer === NONE ? null : form.offer as Offer,
  }
  try {
    let message: string
    if (editId.value === null) {
      const created = await cockpitSend<{ message: string, id: number, key: string }>('POST', '/api/erp/update-keys', body)
      shown.value = { id: created.id, key: created.key }
      message = created.message
    }
    else {
      message = (await cockpitSend<{ message: string }>('PUT', `/api/erp/update-keys/${editId.value}`, body)).message
    }
    useNotice().ok(message)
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

async function reveal(k: UpdateKey) {
  if (shown.value?.id === k.id) {
    shown.value = null
    return
  }
  const result = await run(`reveal-${k.id}`, () => cockpitPost<{ key: string }>(`/api/erp/update-keys/${k.id}/reveal`))
  if (result !== null) shown.value = { id: k.id, key: result.key }
}

// Steps that cut an app off ask once more: the first click changes the button's text.
const confirming = ref<string | null>(null)
function confirmed(step: string): boolean {
  const yes = confirming.value === step
  confirming.value = yes ? null : step
  return yes
}
async function block(k: UpdateKey) {
  if (!k.blocked && !confirmed(`block-${k.id}`)) return
  if (await run(`block-${k.id}`, () => cockpitPost(`/api/erp/update-keys/${k.id}/block`, { blocked: !k.blocked })) !== null) await refresh()
}
async function replace(k: UpdateKey) {
  if (!confirmed(`replace-${k.id}`)) return
  const result = await run(`replace-${k.id}`, () => cockpitPost<{ key: string }>(`/api/erp/update-keys/${k.id}/replace`))
  if (result === null) return
  shown.value = { id: k.id, key: result.key }
  await refresh()
}
async function remove(k: UpdateKey) {
  if (!confirmed(`delete-${k.id}`)) return
  if (await run(`delete-${k.id}`, () => cockpitSend('DELETE', `/api/erp/update-keys/${k.id}`)) !== null) await refresh()
}
async function free(k: UpdateKey, installation: string) {
  if (!confirmed(`free-${installation}`)) return
  if (await run(`free-${installation}`, () => cockpitSend('DELETE', `/api/erp/update-keys/${k.id}/installations/${installation}`)) !== null) await refresh()
}
</script>

<template>
  <div v-if="data" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <PageTitle>
        Update-Schlüssel
      </PageTitle>
      <UButton icon="i-lucide-plus" @click="open()">
        Neuer Schlüssel
      </UButton>
    </div>
    <p class="max-w-2xl text-sm text-muted">
      Mit ihrem Schlüssel holt sich eine Kompanie-App neue Versionen aus dem Cockpit. Er gilt für eine echte und eine Testinstallation.
      Bis wann es neue Versionen gibt, bestimmt der Wartungsvertrag. Ohne gültigen Schlüssel läuft die App weiter, nur ohne Updates.
    </p>
    <UAlert
      v-if="data.published === null" color="info" variant="subtle" icon="i-lucide-info"
      title="Noch kein gemeinsames Paket veröffentlicht" description="Bis zur Umstellung bekommen alle Apps ihre Updates wie bisher, die Schlüssel werden noch nicht gebraucht." />
    <p v-else class="text-sm text-muted">
      Freigegeben: {{ data.published.stable ?? 'noch keine' }} · Vorabversion: {{ data.published.early ?? 'keine' }} · Stand {{ time(data.published.receivedAt) }}
    </p>

    <UCard v-if="data.keys.length === 0">
      <p class="text-sm text-muted">
        Noch keine Schlüssel.
      </p>
    </UCard>
    <div v-else class="grid gap-4 lg:grid-cols-2">
      <UCard v-for="k in data.keys" :key="k.id">
        <div class="space-y-3 text-sm">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <h2 class="font-semibold text-highlighted">
                {{ k.name }}
              </h2>
              <p class="text-xs break-all text-muted">
                {{ k.kompanie }}
              </p>
            </div>
            <ToneBadge :label="state(k).label" :tone="state(k).tone" />
          </div>
          <p>{{ contractText(k) }}</p>
          <p v-if="k.offer">
            Gebucht: {{ OFFERS[k.offer] }}
          </p>
          <p v-if="k.note" class="whitespace-pre-line text-muted">
            {{ k.note }}
          </p>

          <div v-if="shown?.id === k.id" class="flex items-center gap-2">
            <UInput :model-value="shown.key" readonly class="w-full font-mono text-xs" :aria-label="`Schlüssel von ${k.name}`" />
            <UButton color="neutral" variant="outline" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" aria-label="Schlüssel kopieren" @click="copy" />
          </div>

          <div>
            <h3 class="font-medium">
              Installationen
            </h3>
            <p v-if="k.installations.length === 0" class="text-muted">
              Noch keine App nutzt diesen Schlüssel.
            </p>
            <ul v-else class="divide-y divide-default">
              <li v-for="i in k.installations" :key="i.installationId" class="flex flex-wrap items-center justify-between gap-2 py-1">
                <span>
                  {{ i.testSystem ? 'Testinstallation' : 'Echte Installation' }}<template v-if="i.version"> · {{ i.version }}</template>
                  <span class="block text-xs text-muted">zuletzt {{ time(i.lastSeen) }}</span>
                </span>
                <UButton size="xs" color="neutral" :variant="confirming === `free-${i.installationId}` ? 'solid' : 'ghost'" :loading="busy === `free-${i.installationId}`" @click="free(k, i.installationId)">
                  {{ confirming === `free-${i.installationId}` ? 'Wirklich freigeben?' : 'Platz freigeben' }}
                </UButton>
              </li>
            </ul>
          </div>

          <div class="flex flex-wrap gap-2">
            <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-eye" :loading="busy === `reveal-${k.id}`" @click="reveal(k)">
              {{ shown?.id === k.id ? 'Schlüssel verbergen' : 'Schlüssel zeigen' }}
            </UButton>
            <UButton size="xs" color="neutral" variant="outline" icon="i-lucide-pencil" @click="open(k)">
              Bearbeiten
            </UButton>
            <UButton size="xs" color="neutral" :variant="confirming === `replace-${k.id}` ? 'solid' : 'outline'" icon="i-lucide-refresh-cw" :loading="busy === `replace-${k.id}`" @click="replace(k)">
              {{ confirming === `replace-${k.id}` ? 'Wirklich? Der alte gilt dann nicht mehr' : 'Ersetzen' }}
            </UButton>
            <UButton size="xs" :color="k.blocked ? 'neutral' : 'error'" :variant="confirming === `block-${k.id}` ? 'solid' : 'outline'" :icon="k.blocked ? 'i-lucide-lock-open' : 'i-lucide-lock'" :loading="busy === `block-${k.id}`" @click="block(k)">
              {{ k.blocked ? 'Freigeben' : confirming === `block-${k.id}` ? 'Wirklich sperren?' : 'Sperren' }}
            </UButton>
            <UButton v-if="k.installations.length === 0" size="xs" color="error" :variant="confirming === `delete-${k.id}` ? 'solid' : 'ghost'" icon="i-lucide-trash-2" :loading="busy === `delete-${k.id}`" @click="remove(k)">
              {{ confirming === `delete-${k.id}` ? 'Wirklich löschen?' : 'Löschen' }}
            </UButton>
          </div>
        </div>
      </UCard>
    </div>

    <UModal v-model:open="formOpen" :title="editId === null ? 'Neuer Schlüssel' : 'Schlüssel bearbeiten'">
      <template #body>
        <form id="update-key" class="space-y-3" @submit.prevent="save">
          <UAlert v-if="formError" color="error" variant="subtle" :title="formError" role="alert" />
          <UFormField label="Kompanie" required>
            <UInput v-model="form.name" :maxlength="100" placeholder="Kompanie Musterstadt" class="w-full" />
          </UFormField>
          <UFormField label="Wartungsvertrag" help="Aus „Wiederkehrend“, dort als Wartungsvertrag markiert.">
            <USelect v-model="form.subscriptionId" :items="contractItems" class="w-full" />
          </UFormField>
          <template v-if="editId === null">
            <p v-if="repo" class="text-sm text-muted">
              Kennung: {{ repo }} (das bisherige Repo, damit der Verlauf zusammenbleibt)
            </p>
            <UFormField v-else label="Kennung" help="Unter diesem Namen meldet sich die App im Cockpit. Lässt sich später nicht ändern.">
              <UInput v-model="form.slug" :maxlength="100" :placeholder="slug || 'kompanie-musterstadt'" class="w-full" />
            </UFormField>
          </template>
          <UFormField label="Gebuchtes Angebot">
            <USelect v-model="form.offer" :items="offerItems" class="w-full" />
          </UFormField>
          <UFormField label="Notiz" hint="optional">
            <UTextarea v-model="form.note" :maxlength="500" :rows="2" class="w-full" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <UButton type="submit" form="update-key" class="ms-auto" :loading="busy === 'save'">
          {{ editId === null ? 'Anlegen' : 'Speichern' }}
        </UButton>
      </template>
    </UModal>
  </div>
</template>
