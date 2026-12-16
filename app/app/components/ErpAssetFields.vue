<script setup lang="ts">
import { ASSET_KINDS, ASSET_METHODS, ASSET_ORIGINS, type AssetForm, DISPOSAL_KINDS } from '#shared/lib/assets'

// The fields of a fixed asset, on the page "Anlagen" (new) and on the asset's own page.
// The rules behind the choices are explained in shared/lib/assets.ts.
const form = defineModel<AssetForm>({ required: true })
defineProps<{ smallBusiness: boolean, invoiceLabel?: string | null }>()

const kindItems = Object.entries(ASSET_KINDS).map(([value, label]) => ({ value, label }))
const originItems = Object.entries(ASSET_ORIGINS).map(([value, label]) => ({ value, label }))
const methodItems = Object.entries(ASSET_METHODS).map(([value, label]) => ({ value, label }))
// The select cannot hold an empty value, so "still in use" is 'none' here and '' in the form.
const disposal = computed({
  get: () => form.value.disposalKind === '' ? 'none' : form.value.disposalKind,
  set: (v: string) => { form.value.disposalKind = v === 'none' ? '' : v as AssetForm['disposalKind'] },
})
const disposalItems = [{ value: 'none', label: '– noch im Betrieb –' }, ...Object.entries(DISPOSAL_KINDS).map(([value, label]) => ({ value, label }))]
// Back to "still in use": the date and proceeds of the disposal go too.
watch(() => form.value.disposalKind, (kind) => {
  if (kind === '') Object.assign(form.value, { disposedOn: '', proceeds: '' })
})
const needsLife =computed(() => form.value.method === 'linear' || form.value.method === 'declining')
const methodHelp: Record<string, string> = {
  gwg: 'Bis 800 € netto: im Jahr der Anschaffung ganz als Ausgabe.',
  pool: 'Über 250 bis 1.000 € netto: fünf Jahre lang je ein Fünftel, auch wenn es vorher kaputtgeht. Gilt dann für alle solchen Anschaffungen des Jahres.',
  digital: 'Computer, Monitore, Drucker, Software: Nutzungsdauer ein Jahr, ganz im Jahr der Anschaffung (BMF-Schreiben vom 22.02.2022).',
  linear: 'Gleichmäßig über die Nutzungsdauer laut AfA-Tabelle, im ersten Jahr ab dem Monat der Anschaffung.',
  declining: 'Bei Anschaffung von 07/2025 bis 12/2027: jedes Jahr bis zu 30 % vom Restwert, später wechselt das ERP auf linear, sobald das mehr ist.',
}
</script>

<template>
  <div class="space-y-3">
    <UFormField label="Bezeichnung" required help="z. B. „Laptop Lenovo ThinkPad T14“">
      <UInput v-model="form.name" :maxlength="150" class="w-full" />
    </UFormField>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <UFormField label="Art">
        <USelect v-model="form.kind" :items="kindItems" class="w-full" />
      </UFormField>
      <UFormField label="Herkunft" :help="invoiceLabel ? `Aus der Eingangsrechnung ${invoiceLabel}` : undefined">
        <USelect v-model="form.origin" :items="originItems" class="w-full" :disabled="form.incomingInvoiceId !== ''" />
      </UFormField>
    </div>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <UFormField label="Angeschafft am" required help="Tag der Lieferung">
        <UInput v-model="form.acquiredOn" type="date" class="w-full" />
      </UFormField>
      <UFormField
        :label="form.origin === 'contribution' ? 'Wert bei der Einlage' : 'Anschaffungskosten'" required
        :help="form.origin === 'contribution' ? 'Was es beim Einbringen noch wert war' : smallBusiness ? 'Mit Umsatzsteuer (Kleinunternehmer)' : 'Ohne Umsatzsteuer'">
        <UInput v-model="form.cost" inputmode="decimal" placeholder="1.499,00" class="w-full" />
      </UFormField>
      <UFormField label="Davon netto" required help="Ohne Umsatzsteuer; entscheidet über die Grenzen">
        <UInput v-model="form.net" inputmode="decimal" placeholder="1.259,66" class="w-full" />
      </UFormField>
    </div>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <UFormField label="Abschreibung" class="sm:col-span-2" :help="methodHelp[form.method]">
        <USelect v-model="form.method" :items="methodItems" class="w-full" />
      </UFormField>
      <UFormField v-if="needsLife" label="Nutzungsdauer (Jahre)" required help="Laut AfA-Tabelle">
        <UInput v-model="form.usefulLife" inputmode="decimal" placeholder="z. B. 13" class="w-full" />
      </UFormField>
    </div>
    <UFormField label="Privater Anteil (%)" hint="optional" help="Nutzt du es auch privat, zählt dieser Anteil der Abschreibung als Entnahme. Über 90 % geht nicht.">
      <UInput v-model="form.privateShare" inputmode="decimal" placeholder="0" class="w-32" />
    </UFormField>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <UFormField label="Abgang">
        <USelect v-model="disposal" :items="disposalItems" class="w-full" />
      </UFormField>
      <template v-if="form.disposalKind !== ''">
        <UFormField label="Am" required>
          <UInput v-model="form.disposedOn" type="date" class="w-full" />
        </UFormField>
        <UFormField :label="form.disposalKind === 'withdrawn' ? 'Wert bei der Entnahme' : 'Erlös'" :help="form.disposalKind === 'scrapped' ? '0, wenn es nichts gebracht hat' : undefined">
          <UInput v-model="form.proceeds" inputmode="decimal" placeholder="0,00" class="w-full" />
        </UFormField>
      </template>
    </div>
    <UFormField label="Notiz" hint="optional">
      <UTextarea v-model="form.note" :maxlength="500" :rows="2" class="w-full" />
    </UFormField>
  </div>
</template>
