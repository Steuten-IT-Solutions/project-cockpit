<script setup lang="ts" generic="T extends string | number | null">
import { customerForm, customerFormBody, customerFormNamed } from '#shared/lib/customerForm'
import type { Customer, CustomerCategory } from '#shared/types/erp'

// A customer select with search, and "Neuen Kunden anlegen" at the end of the list: it opens a
// window with the customer's fields, so the form underneath (appointment, invoice …) stays as it
// is. What was typed into the search becomes the new customer's name.
//
// The values differ between pages (a number, a text, "customer-7" in the price list), so the
// page itself adds the new customer to its choices and selects it, on "created".
defineOptions({ inheritAttrs: false })
const model = defineModel<T>({ required: true })
const props = withDefaults(defineProps<{
  items: { label: string, value: NonNullable<T> }[]
  placeholder?: string
  /** Shows an X that removes the choice. */
  clear?: boolean
  loading?: boolean
}>(), { placeholder: 'Kunde wählen' })
// Plain types for the select: its own type rules do not cope with the open type T.
const choices = computed<{ label: string, value: string | number }[]>(() => props.items)
const choice = computed<string | number | null>({ get: () => model.value, set: (value) => { model.value = value as T } })
const emit = defineEmits<{ created: [customer: Customer], clear: [] }>()

// Customers belong to the sales area; the server checks it too.
const access = useAccess()
const mayCreate = computed(() => access.can('sales'))

const notice = useNotice()
const listOpen = ref(false)
const search = ref('')
const formOpen = ref(false)
const form = ref(customerForm())
// The category decides which price of a price list the customer gets, so it is asked for here.
const NO_CATEGORY = 'none'
const category = ref(NO_CATEGORY)
const categories = ref<CustomerCategory[]>([])
const categoryItems = computed(() => [{ value: NO_CATEGORY, label: '– keine –' }, ...categories.value.map(c => ({ value: String(c.id), label: c.name }))])
async function loadCategories() {
  if (categories.value.length > 0) return
  try {
    categories.value = (await $fetch<{ categories: CustomerCategory[] }>('/api/erp/customer-categories')).categories.filter(c => !c.archived)
  }
  catch (e) {
    notice.warn(`Kundenkategorien konnten nicht geladen werden: ${errorMessage(e)}`)
  }
}
const formId = useId()
const error = ref<string | null>(null)
const saving = ref(false)

function openForm() {
  form.value = customerFormNamed(search.value)
  category.value = NO_CATEGORY
  void loadCategories()
  error.value = null
  listOpen.value = false
  formOpen.value = true
}

async function create() {
  if (saving.value) return
  error.value = null
  saving.value = true
  try {
    const result = await cockpitPost<{ customer: Customer, message: string }>('/api/erp/customers', { ...customerFormBody(form.value), categoryId: category.value === NO_CATEGORY ? '' : category.value })
    notice.ok(result.message)
    formOpen.value = false
    emit('created', result.customer)
  }
  catch (e) {
    error.value = errorMessage(e)
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <USelectMenu
    v-model="choice"
    v-model:open="listOpen"
    v-model:search-term="search"
    :items="choices"
    value-key="value"
    :placeholder="placeholder"
    :search-input="{ placeholder: 'Kunde suchen …' }"
    :clear="clear"
    :loading="loading"
    class="w-full"
    v-bind="$attrs"
    @clear="emit('clear')"
  >
    <template #empty>
      {{ search.trim() ? 'Kein Treffer.' : 'Noch keine Kunden.' }}
    </template>
    <template v-if="mayCreate" #content-bottom>
      <div class="border-t border-default p-1">
        <UButton block color="primary" variant="ghost" icon="i-lucide-user-plus" class="justify-start" @click="openForm">
          <span class="truncate">{{ search.trim() ? `„${search.trim()}“ neu anlegen` : 'Neuen Kunden anlegen' }}</span>
        </UButton>
      </div>
    </template>
  </USelectMenu>

  <!-- Not closed by a tap outside, so a half typed address is not lost by accident. -->
  <UModal v-model:open="formOpen" title="Neuer Kunde" description="Weitere Angaben wie Projekt oder Zahlungsbedingung kannst du später beim Kunden eintragen." :dismissible="false">
    <template #body>
      <form :id="formId" @submit.prevent="create">
        <CustomerFields v-model="form" />
        <UFormField label="Kundenkategorie" help="Bestimmt den Preis aus deinen Preislisten, z. B. für Privatkunden." class="mt-3">
          <USelect v-model="category" :items="categoryItems" class="w-full" />
        </UFormField>
      </form>
    </template>
    <template #footer>
      <!-- The error stands next to the button: on a phone the top of the form is scrolled away. -->
      <div class="w-full space-y-3">
        <UAlert v-if="error" color="error" variant="subtle" :title="error" role="alert" />
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="formOpen = false">
            Abbrechen
          </UButton>
          <UButton type="submit" :form="formId" :loading="saving">
            Anlegen
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
