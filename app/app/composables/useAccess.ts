import { type Area, canAccess, canOpen, type Role } from '#shared/lib/access'

/**
 * What the logged-in user's roles open, for hiding menu entries, tiles and buttons. Only a
 * convenience: the server checks the roles on every request (server/middleware/session.ts).
 */
export function useAccess() {
  const session = useCockpitSession()
  const roles = computed<Role[]>(() => session.value?.user?.roles ?? [])
  return {
    roles,
    can: (area: Area) => canAccess(roles.value, area),
    canOpen: (path: string) => canOpen(roles.value, path),
  }
}
