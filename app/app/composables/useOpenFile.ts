/**
 * Opens a file of the cockpit (a PDF, a received invoice) so that it also works in the
 * installed app.
 *
 * In a browser tab the file simply opens in a new tab. In the installed app (PWA) Android hands
 * such a link to Chrome as if another app had sent it; the session cookie is SameSite=Strict,
 * so Chrome leaves it out and the file answers with the login page. There the app fetches the
 * file itself (with its cookie) and hands it to the browser as a download, which Android offers
 * to open with the PDF viewer.
 *
 * The file is only ever downloaded, never shown from a blob: address: such an address would run
 * on the cockpit's own origin, and received files come from strangers.
 */
export function useOpenFile() {
  const installed = () => import.meta.client && window.matchMedia('(display-mode: standalone)').matches
  const busy = ref(false)

  /**
   * @param url the file's address, e.g. /api/erp/invoices/12/pdf
   * @param tab a tab opened beforehand (see openTab), so that the browser does not block it
   */
  async function open(url: string, tab: Window | null = null): Promise<void> {
    if (!installed()) {
      if (tab !== null) tab.location.href = url
      else window.open(url, '_blank', 'noopener')
      return
    }
    busy.value = true
    try {
      const response = await fetch(url, { credentials: 'same-origin' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const blob = await response.blob()
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'datei'
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = name
      document.body.append(link)
      link.click()
      link.remove()
      // Long enough for the browser to start the download.
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    }
    catch {
      useNotice().fail(new Error('Die Datei konnte nicht geladen werden.'))
    }
    finally {
      busy.value = false
    }
  }

  /** A new tab for a file that is only known after a request; null in the installed app. */
  function openTab(): Window | null {
    return installed() ? null : window.open('', '_blank')
  }

  return { open, openTab, busy }
}
