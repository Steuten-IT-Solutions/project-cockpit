// A file handed from the Ablage (pages/erp/inbox.vue) to the page that finishes it, e.g. a
// private bank statement whose bookings are assigned on "Kontoauszüge". It lives only in this
// browser tab's memory (never on the server, never in storage), so a private statement is
// still dropped once the page is left. Module-level on purpose: a File cannot go through
// Nuxt's useState, which is meant for data sent from the server.
const handed = shallowRef<{ to: string, file: File } | null>(null)

/** Hands `file` to the page `to` and opens it. */
export async function handOver(to: string, file: File): Promise<void> {
  handed.value = { to, file }
  await navigateTo(to)
}

/** The file handed to the page `to`, once: taking it clears it. */
export function takeHandedFile(to: string): File | null {
  const item = handed.value
  if (item === null || item.to !== to) return null
  handed.value = null
  return item.file
}
