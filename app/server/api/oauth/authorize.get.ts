import { isActive } from '../../lib/auth'

// The consent page /oauth/authorize asks here what to show. Not logged in: the request is kept
// in the session and the page sends to the login, which comes back here afterwards
// (server/api/login/code.post.ts). Logged in: the name of the program that asks for access.
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const check = await checkAuthorize(event, query)
  if (check.kind === 'invalid') return { error: check.message }
  if (check.kind === 'redirect') return { redirect: check.url }

  const session = requireSession(event)
  const user = session.userId === null ? null : await useCockpit(event).users.findById(session.userId)
  if (user === null || !isActive(user)) {
    const search = getRequestURL(event).search
    if (search.length <= 4000) session.update(data => (data.returnTo = `/oauth/authorize${search}`))
    await commitSession(event)
    return { login: true }
  }
  await commitSession(event)
  return {
    client: { name: check.client.name, redirectHost: new URL(check.request.redirectUri).host },
    username: user.username,
  }
})
