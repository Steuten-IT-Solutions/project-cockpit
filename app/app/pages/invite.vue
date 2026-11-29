<script setup lang="ts">
// The link of an invitation (Einstellungen → Benutzer): the new user sets a password and connects
// an authenticator app, then logs in as usual. Works without a login; the link is the proof and
// works once, for 48 hours.
definePageMeta({ layout: false })
useHead({ title: 'Zugang einrichten · Cockpit' })

const route = useRoute()
const token = computed(() => String(route.query.token ?? ''))
const { data: invitation, error: invalid } = await useFetch<{ username: string, firstName: string | null, expiresAt: string }>('/api/invite', { query: { token } })

const step = ref<'password' | 'totp' | 'done'>('password')
const password = ref('')
const passwordConfirm = ref('')
const code = ref('')
const qr = ref('')
const secret = ref('')
const codes = ref<string[]>([])
const error = ref<string | null>(null)
const busy = ref(false)

async function run(action: () => Promise<void>) {
  busy.value = true
  error.value = null
  try {
    await action()
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    busy.value = false
  }
}

const start = () => run(async () => {
  const result = await cockpitPost<{ qr: string, secret: string }>('/api/invite/start', {
    token: token.value, password: password.value, passwordConfirm: passwordConfirm.value,
  })
  qr.value = result.qr
  secret.value = result.secret
  password.value = ''
  passwordConfirm.value = ''
  step.value = 'totp'
})

const confirm = () => run(async () => {
  const result = await cockpitPost<{ codes: string[] }>('/api/invite/confirm', { token: token.value, code: code.value })
  codes.value = result.codes
  step.value = 'done'
})
</script>

<template>
  <div class="flex min-h-screen items-center justify-center bg-default px-4 py-8">
    <UCard class="w-full max-w-md">
      <template v-if="invalid || !invitation">
        <h1 class="mb-2 text-lg font-semibold text-highlighted">
          Link nicht mehr gültig
        </h1>
        <p class="mb-4 text-sm">
          Der Link ist ungültig, abgelaufen oder wurde schon benutzt. Bitte die Person, die dich eingeladen hat, um einen neuen.
        </p>
        <UButton to="/login" block variant="outline" color="neutral">
          Zur Anmeldung
        </UButton>
      </template>

      <template v-else-if="step === 'password'">
        <h1 class="mb-2 text-lg font-semibold text-highlighted">
          Willkommen{{ invitation.firstName ? `, ${invitation.firstName}` : '' }}
        </h1>
        <p class="mb-4 text-sm">
          Lege ein Passwort für deinen Zugang fest. Danach verbindest du eine Authenticator-App; ohne sie ist keine Anmeldung möglich.
        </p>
        <form class="space-y-4" @submit.prevent="start">
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />
          <UFormField label="Benutzername" name="username">
            <UInput :model-value="invitation.username" autocomplete="username" disabled class="w-full" />
          </UFormField>
          <UFormField label="Passwort (mindestens 12 Zeichen)" name="password">
            <UInput v-model="password" type="password" autocomplete="new-password" required :minlength="12" class="w-full" />
          </UFormField>
          <UFormField label="Passwort wiederholen" name="passwordConfirm">
            <UInput v-model="passwordConfirm" type="password" autocomplete="new-password" required :minlength="12" class="w-full" />
          </UFormField>
          <UButton type="submit" block :loading="busy">
            Weiter
          </UButton>
        </form>
      </template>

      <template v-else-if="step === 'totp'">
        <h1 class="mb-2 text-lg font-semibold text-highlighted">
          Authenticator-App verbinden
        </h1>
        <ol class="mb-4 list-decimal space-y-1 pl-5 text-sm">
          <li>Öffne deine Authenticator-App und füge ein neues Konto hinzu.</li>
          <li>Scanne den QR-Code – oder tippe auf dem Handy den Schlüssel unten ab.</li>
          <li>Gib den angezeigten 6-stelligen Code ein.</li>
        </ol>
        <img :src="qr" alt="QR-Code für die Authenticator-App" width="220" height="220" class="mx-auto mb-3 rounded bg-white">
        <p class="text-sm text-muted">
          Schlüssel zum Abtippen:
        </p>
        <p class="mb-4 break-all font-mono text-sm">
          {{ secret }}
        </p>
        <form class="space-y-4" @submit.prevent="confirm">
          <UAlert v-if="error" color="error" variant="subtle" :title="error" />
          <UFormField label="Code aus der App" name="code">
            <UInput v-model="code" inputmode="numeric" pattern="\d{3}\s?\d{3}" autocomplete="one-time-code" required class="w-full" />
          </UFormField>
          <UButton type="submit" block :loading="busy">
            Bestätigen
          </UButton>
        </form>
      </template>

      <template v-else>
        <h1 class="mb-2 text-lg font-semibold text-highlighted">
          Zugang eingerichtet
        </h1>
        <p class="mb-3 text-sm">
          <strong>Speichere diese Wiederherstellungscodes jetzt</strong> – zum Beispiel im Passwort-Manager.
          Jeder Code funktioniert genau einmal, falls du keinen Zugriff auf die Authenticator-App hast.
          Sie werden nur dieses eine Mal angezeigt.
        </p>
        <ul class="mb-4 grid grid-cols-2 gap-1 font-mono text-sm">
          <li v-for="c in codes" :key="c">
            {{ c }}
          </li>
        </ul>
        <UButton to="/login" block>
          Zur Anmeldung
        </UButton>
      </template>
    </UCard>
  </div>
</template>
