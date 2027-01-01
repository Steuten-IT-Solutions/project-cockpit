import { canOpen } from '#shared/lib/access'

// Every page needs a login, except the two login steps, the setup of the first account, the
// invitation link and the pages for customers (confirming by link, withdrawing). A page the user's roles do not open leads to the start page; the server
// refuses its data anyway.
export default defineNuxtRouteMiddleware(async (to) => {
  const state = useCockpitSession()
  const session = state.value ?? await refreshCockpitSession()

  // The consent page of the MCP server sends to the login itself, so it can come back afterwards.
  if (to.path === '/setup' || to.path === '/invite' || to.path === '/oauth/authorize' || to.path === '/bestaetigen' || to.path === '/widerruf') {
    return
  }
  if (to.path === '/login') {
    return session.user !== null ? navigateTo('/') : undefined
  }
  if (to.path === '/login/code') {
    if (session.user !== null) {
      return navigateTo('/')
    }
    return session.pending ? undefined : navigateTo('/login')
  }
  if (session.user === null) {
    return navigateTo('/login')
  }
  if (!canOpen(session.user.roles, to.path)) {
    return navigateTo('/')
  }
})
