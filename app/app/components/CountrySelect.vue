<script setup lang="ts">
import { countryItems } from '#shared/lib/countries'

// A country as an input that filters the list while typing ("öst" finds Österreich, "GB" the
// United Kingdom); only a country from the list can be chosen, and the ISO code is stored, e.g.
// "DE". Deutschland and the neighbours come first.
const model = defineModel<string>({ required: true })
// A stored code the list does not know (e.g. from an e-invoice) stays selectable.
const items = computed(() => countryItems(model.value))
</script>

<template>
  <UInputMenu
    v-model="model"
    :items="items"
    value-key="value"
    :filter-fields="['label', 'value']"
    open-on-focus
    placeholder="Land eingeben …"
    class="w-full"
  />
</template>
