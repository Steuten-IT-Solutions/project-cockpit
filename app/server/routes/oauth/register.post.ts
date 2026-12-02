import { parseRegistration } from '../../lib/mcp/oauth'

// POST /oauth/register: Dynamic Client Registration (RFC 7591). Claude registers itself here
// before the first login. Open to anyone, like the RFC intends, but only Claude's redirect
// addresses are accepted, and a registration alone grants nothing: the user still has to log in
// and allow the access.
export default defineEventHandler(async (event) => {
  try {
    const registration = parseRegistration(await readBody(event).catch(() => null))
    const store = useOAuth(event)
    await store.cleanup()
    const { id, secret } = await store.register(registration)
    return oauthJson(event, 201, {
      client_id: id,
      ...(secret === null ? {} : { client_secret: secret, client_secret_expires_at: 0 }),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: registration.name,
      redirect_uris: registration.redirectUris,
      token_endpoint_auth_method: registration.authMethod,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    })
  }
  catch (e) {
    return oauthFailure(event, e)
  }
})
