<script setup lang="ts">
import { type Role, ROLES, roleLabels, suggestUsername } from '#shared/lib/access'
import type { InvitationResult, ManagedUser } from '#shared/types/users'

// Einstellungen → Benutzer: create users, give them roles, invite them by link, disable them or
// reset their access. Only super users see this tab; the server checks every request again and
// refuses to leave the company without an active super user.
const { data, refresh } = await useFetch<{ users: ManagedUser[], me: number }>('/api/users')
const { busy, run } = useAction()
const { time } = useFormat()

const ROLE_LIST = (Object.keys(ROLES) as Role[]).map(value => ({ value, label: ROLES[value].label, description: ROLES[value].description }))
const STATUS: Record<ManagedUser['status'], { label: string, color: 'success' | 'warning' | 'neutral' }> = {
  active: { label: 'Aktiv', color: 'success' },
  invited: { label: 'Eingeladen', color: 'warning' },
  disabled: { label: 'Deaktiviert', color: 'neutral' },
}

// One form for "new" and for editing; editId null = new user.
const editId = ref<number | null>(null)
/** The username as it was when editing started, for the heading. */
const editName = ref('')
const formOpen = ref(false)
const form = reactive({ username: '', firstName: '', lastName: '', email: '', roles: [] as Role[] })
// A new user's username follows first and last name ("VornameNachname") until it is typed by hand.
const usernameTyped = ref(false)
watch(() => [form.firstName, form.lastName], () => {
  if (editId.value === null && !usernameTyped.value) form.username = suggestUsername(form.firstName, form.lastName)
})
function openNew() {
  editId.value = null
  Object.assign(form, { username: '', firstName: '', lastName: '', email: '', roles: [] })
  usernameTyped.value = false
  formOpen.value = true
}
function openEdit(u: ManagedUser) {
  editId.value = u.id
  editName.value = u.username
  Object.assign(form, { username: u.username, firstName: u.firstName ?? '', lastName: u.lastName ?? '', email: u.email ?? '', roles: [...u.roles] })
  formOpen.value = true
}
function toggleRole(role: Role, on: boolean | 'indeterminate') {
  form.roles = on === true ? [...new Set([...form.roles, role])] : form.roles.filter(r => r !== role)
}

// The last invitation link, shown once so it can be passed on (e-mail, chat, in person).
const invitation = ref<(InvitationResult & { username: string }) | null>(null)
const copied = ref(false)
async function copyLink() {
  if (invitation.value === null) return
  try {
    await navigator.clipboard.writeText(invitation.value.link)
    copied.value = true
  }
  catch {
    copied.value = false
  }
}

async function save() {
  const body = { username: form.username, firstName: form.firstName, lastName: form.lastName, email: form.email, roles: form.roles }
  if (editId.value === null) {
    const result = await run('save', () => cockpitPost<InvitationResult & { id: number }>('/api/users', body))
    if (result === null) return
    invitation.value = { ...result, username: form.username }
    copied.value = false
  }
  else if (await run('save', () => cockpitSend('PUT', `/api/users/${editId.value}`, body)) === null) {
    return
  }
  formOpen.value = false
  await refresh()
}

// Actions that lock someone out need a second click ("Wirklich …?").
const armed = ref<string | null>(null)
function needsSecondClick(key: string): boolean {
  if (armed.value === key) {
    armed.value = null
    return false
  }
  armed.value = key
  return true
}

async function invite(u: ManagedUser, reset: boolean) {
  if (reset && needsSecondClick(`reset-${u.id}`)) return
  const result = await run(`invite-${u.id}`, () => cockpitPost<InvitationResult>(`/api/users/${u.id}/invite`, { reset }))
  if (result !== null) {
    invitation.value = { ...result, username: u.username }
    copied.value = false
  }
  await refresh()
}
async function setDisabled(u: ManagedUser, disabled: boolean) {
  if (disabled && needsSecondClick(`disable-${u.id}`)) return
  await run(`disable-${u.id}`, () => cockpitPost(`/api/users/${u.id}/${disabled ? 'disable' : 'enable'}`))
  await refresh()
}
async function remove(u: ManagedUser) {
  if (needsSecondClick(`delete-${u.id}`)) return
  await run(`delete-${u.id}`, () => cockpitSend('DELETE', `/api/users/${u.id}`))
  await refresh()
}
</script>

<template>
  <div id="benutzer" class="space-y-4">
    <UAlert
      v-if="invitation"
      :color="invitation.mailed ? 'success' : 'warning'"
      variant="subtle"
      :title="`Einladung für ${invitation.username}`"
      :description="invitation.message"
      close
      @update:open="invitation = null"
    >
      <template #actions>
        <div class="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
          <UInput :model-value="invitation.link" readonly class="min-w-0 flex-1 font-mono" aria-label="Einladungslink" />
          <UButton :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" color="neutral" variant="outline" @click="copyLink">
            {{ copied ? 'Kopiert' : 'Link kopieren' }}
          </UButton>
        </div>
      </template>
    </UAlert>

    <UCard>
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="font-semibold text-highlighted">
              Benutzer
            </h2>
            <p class="text-xs text-muted">
              Neue Benutzer bekommen einen Einladungslink (48 Stunden, einmalig) und legen darüber Passwort und Authenticator-App selbst fest.
            </p>
          </div>
          <UButton icon="i-lucide-user-plus" @click="openNew">
            Benutzer anlegen
          </UButton>
        </div>
      </template>

      <form v-if="formOpen" class="mb-4 grid gap-3 rounded-lg border border-default p-3 sm:grid-cols-2" @submit.prevent="save">
        <h3 class="font-medium text-highlighted sm:col-span-2">
          {{ editId === null ? 'Neuer Benutzer' : `${editName} bearbeiten` }}
        </h3>
        <UFormField label="Vorname" help="Für die Begrüßung auf der Startseite.">
          <UInput v-model="form.firstName" required :maxlength="64" class="w-full" />
        </UFormField>
        <UFormField label="Nachname">
          <UInput v-model="form.lastName" required :maxlength="64" autocomplete="off" class="w-full" />
        </UFormField>
        <UFormField label="Benutzername" :help="editId === null ? 'Vorschlag aus Vor- und Nachname.' : 'Zum Anmelden. Nach einer Änderung meldet sich die Person mit dem neuen Namen an.'">
          <UInput v-model="form.username" autocapitalize="none" :spellcheck="false" required :minlength="3" :maxlength="64" class="w-full" @update:model-value="usernameTyped = true" />
        </UFormField>
        <UFormField label="E-Mail" help="Bekommt den Einladungslink. Ohne Adresse gibst du ihn selbst weiter.">
          <UInput v-model="form.email" type="email" :maxlength="255" class="w-full" />
        </UFormField>
        <fieldset class="space-y-2 sm:col-span-2">
          <legend class="mb-1 text-sm font-medium text-highlighted">
            Rollen
          </legend>
          <UCheckbox
            v-for="r in ROLE_LIST"
            :key="r.value"
            :model-value="form.roles.includes(r.value)"
            :label="r.label"
            :description="r.description"
            @update:model-value="toggleRole(r.value, $event)"
          />
        </fieldset>
        <div class="flex gap-2 sm:col-span-2">
          <UButton type="submit" :loading="busy === 'save'">
            {{ editId === null ? 'Anlegen und einladen' : 'Speichern' }}
          </UButton>
          <UButton color="neutral" variant="ghost" @click="formOpen = false">
            Abbrechen
          </UButton>
        </div>
      </form>

      <ul v-if="data" class="divide-y divide-default">
        <li v-for="u in data.users" :key="u.id" class="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
          <div class="min-w-0 flex-1">
            <p class="flex flex-wrap items-center gap-2 font-medium text-highlighted">
              {{ [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username }}
              <span class="text-sm font-normal text-muted">{{ u.username }}</span>
              <UBadge :color="STATUS[u.status].color" variant="subtle" size="sm" :label="STATUS[u.status].label" />
              <UBadge v-if="u.id === data.me" color="neutral" variant="outline" size="sm" label="Du" />
            </p>
            <p class="text-xs text-muted">
              {{ roleLabels(u.roles) }}<template v-if="u.email">
                · {{ u.email }}
              </template>
              · <template v-if="u.status === 'invited'">
                {{ u.inviteExpiresAt ? `Link gültig bis ${time(u.inviteExpiresAt)}` : 'Link abgelaufen' }}
              </template><template v-else>
                {{ u.lastLoginAt ? `zuletzt angemeldet ${time(u.lastLoginAt)}` : 'noch nie angemeldet' }}
              </template>
            </p>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-pencil" @click="openEdit(u)">
              Bearbeiten
            </UButton>
            <UButton v-if="u.status === 'invited'" size="sm" color="neutral" variant="outline" icon="i-lucide-link" :loading="busy === `invite-${u.id}`" @click="invite(u, false)">
              Neuer Link
            </UButton>
            <UButton v-if="u.status === 'active' && u.id !== data.me" size="sm" color="warning" variant="outline" icon="i-lucide-rotate-ccw" :loading="busy === `invite-${u.id}`" @click="invite(u, true)">
              {{ armed === `reset-${u.id}` ? 'Wirklich zurücksetzen?' : 'Zugang zurücksetzen' }}
            </UButton>
            <UButton v-if="u.status !== 'disabled' && u.id !== data.me" size="sm" color="error" variant="outline" icon="i-lucide-user-x" :loading="busy === `disable-${u.id}`" @click="setDisabled(u, true)">
              {{ armed === `disable-${u.id}` ? 'Wirklich deaktivieren?' : 'Deaktivieren' }}
            </UButton>
            <UButton v-if="u.status === 'disabled'" size="sm" color="neutral" variant="outline" icon="i-lucide-user-check" :loading="busy === `disable-${u.id}`" @click="setDisabled(u, false)">
              Aktivieren
            </UButton>
            <UButton v-if="u.status === 'invited' && u.lastLoginAt === null" size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" :loading="busy === `delete-${u.id}`" @click="remove(u)">
              {{ armed === `delete-${u.id}` ? 'Wirklich löschen?' : 'Löschen' }}
            </UButton>
          </div>
        </li>
      </ul>
    </UCard>
  </div>
</template>
