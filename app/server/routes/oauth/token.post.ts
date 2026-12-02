import { basicCredentials, OAuthError, resourceMatches } from '../../lib/mcp/oauth'

// POST /oauth/token: swaps a one-time code (with the PKCE verifier) or a refresh token for new
// tokens. Form-encoded as OAuth requires; no session and no CSRF token here, the client proves
// itself with its id (and secret, if it has one) and the code or refresh token.
export default defineEventHandler(async (event) => {
  try {
    const body = await readBody<Record<string, unknown>>(event).catch(() => null)
    if (typeof body !== 'object' || body === null) throw new OAuthError('invalid_request', 'Expected a form-encoded body.')
    const field = (name: string) => (typeof body[name] === 'string' ? body[name] as string : null)

    // The client: from "Authorization: Basic" or from the body.
    const basic = basicCredentials(getRequestHeader(event, 'authorization'))
    const clientId = basic?.id ?? field('client_id')
    if (clientId === null) throw new OAuthError('invalid_client', 'client_id is missing.', 401)
    const store = useOAuth(event)
    const client = await store.authenticate(clientId, basic?.secret ?? field('client_secret'))
    if (!resourceMatches(field('resource'), publicOrigin(event))) {
      throw new OAuthError('invalid_target', 'This server issues tokens only for its /mcp endpoint.')
    }

    const grantType = field('grant_type')
    if (grantType === 'authorization_code') {
      const code = field('code')
      const redirectUri = field('redirect_uri')
      const verifier = field('code_verifier')
      if (code === null || redirectUri === null || verifier === null) {
        throw new OAuthError('invalid_request', 'code, redirect_uri and code_verifier are required.')
      }
      return oauthJson(event, 200, await store.exchangeCode(client, code, redirectUri, verifier))
    }
    if (grantType === 'refresh_token') {
      const refresh = field('refresh_token')
      if (refresh === null) throw new OAuthError('invalid_request', 'refresh_token is required.')
      return oauthJson(event, 200, await store.refresh(client, refresh))
    }
    throw new OAuthError('unsupported_grant_type', 'Supported: authorization_code, refresh_token.')
  }
  catch (e) {
    return oauthFailure(event, e)
  }
})
