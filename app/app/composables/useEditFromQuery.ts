/**
 * Opens a record of a list page for editing when the address names it (?edit=12), as the
 * global search links to it. Also when the page is already open and only the address
 * changes (another search hit on the same page).
 */
export function useEditFromQuery<T extends { id: number }>(list: () => T[] | undefined, edit: (record: T) => void) {
  const route = useRoute()
  // In the browser only: edit() scrolls to the form.
  onMounted(() => {
    watch(() => route.query.edit, (value) => {
      const id = Number(value)
      if (!Number.isInteger(id) || id <= 0) return
      const record = list()?.find(r => r.id === id)
      if (record !== undefined) edit(record)
    }, { immediate: true })
  })
}
