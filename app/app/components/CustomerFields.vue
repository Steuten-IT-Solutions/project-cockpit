<script setup lang="ts">
import { type CustomerForm, NO_SALUTATION } from '#shared/lib/customerForm'
import { CUSTOMER_KINDS } from '#shared/lib/erp'
import { LANGUAGES } from '#shared/lib/language'
import { SALUTATIONS } from '#shared/lib/personName'

// Name, address, e-mail, language and VAT id of a customer: the same fields on the customer
// page and in the window "Neuer Kunde" of the customer selects (CustomerPicker.vue).
const form = defineModel<CustomerForm>({ required: true })

// Without a salutation e-mails greet with the name, or "Sehr geehrte Damen und Herren".
const salutationItems = [{ value: NO_SALUTATION, label: '– keine –' }, ...Object.entries(SALUTATIONS).map(([value, label]) => ({ value, label }))]
const kindItems = Object.entries(CUSTOMER_KINDS).map(([value, label]) => ({ value, label }))
const languageItems = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))
</script>

<template>
  <div class="space-y-3">
    <UFormField label="Art">
      <USelect v-model="form.kind" :items="kindItems" class="w-full" />
    </UFormField>
    <template v-if="form.kind === 'business'">
      <UFormField label="Firma" required>
        <UInput v-model="form.name" :maxlength="100" class="w-full" />
      </UFormField>
      <!-- The contact person: printed in the address block and greeted in e-mails ({anrede}). -->
      <fieldset class="space-y-3">
        <legend class="mb-1 text-sm font-medium text-default">
          Ansprechpartner <span class="font-normal text-muted">(optional)</span>
        </legend>
        <div class="grid gap-3 sm:grid-cols-[8rem_1fr_1fr]">
          <UFormField label="Anrede">
            <USelect v-model="form.contactSalutation" :items="salutationItems" class="w-full" />
          </UFormField>
          <UFormField label="Vorname">
            <UInput v-model="form.contactFirstName" :maxlength="100" autocomplete="off" class="w-full" />
          </UFormField>
          <UFormField label="Nachname">
            <UInput v-model="form.contactLastName" :maxlength="100" autocomplete="off" class="w-full" />
          </UFormField>
        </div>
      </fieldset>
    </template>
    <div v-else class="grid gap-3 sm:grid-cols-[8rem_1fr_1fr]">
      <UFormField label="Anrede">
        <USelect v-model="form.salutation" :items="salutationItems" class="w-full" />
      </UFormField>
      <UFormField label="Vorname">
        <UInput v-model="form.firstName" :maxlength="100" autocomplete="off" class="w-full" />
      </UFormField>
      <UFormField label="Nachname" required>
        <UInput v-model="form.lastName" :maxlength="100" autocomplete="off" class="w-full" />
      </UFormField>
    </div>
    <UFormField label="Straße und Hausnummer" required>
      <UInput v-model="form.street" :maxlength="100" class="w-full" />
    </UFormField>
    <div class="grid grid-cols-3 gap-3">
      <UFormField label="PLZ" required>
        <UInput v-model="form.postcode" :maxlength="10" :inputmode="form.country === 'DE' ? 'numeric' : 'text'" class="w-full" />
      </UFormField>
      <UFormField label="Ort" required class="col-span-2">
        <UInput v-model="form.city" :maxlength="100" class="w-full" />
      </UFormField>
    </div>
    <UFormField label="Land">
      <CountrySelect v-model="form.country" />
    </UFormField>
    <UFormField label="E-Mail für Rechnungen" hint="optional">
      <UInput v-model="form.email" type="email" :maxlength="190" class="w-full" />
    </UFormField>
    <UFormField label="Sprache" help="Sprache der Belege (Rechnung, Angebot, Auftragsbestätigung, Storno, Mahnungen) und der E-Mails an diesen Kunden. Bereits ausgestellte Belege bleiben in ihrer Sprache.">
      <USelect v-model="form.language" :items="languageItems" class="w-full" />
    </UFormField>
    <UFormField v-if="form.kind === 'business'" label="USt-IdNr." hint="optional">
      <UInput v-model="form.vatId" :maxlength="20" placeholder="DE123456789" class="w-full" />
    </UFormField>
  </div>
</template>
