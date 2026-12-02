import { authorizationServerMetadata } from '../lib/mcp/oauth'

// GET /.well-known/oauth-authorization-server (RFC 8414): the cockpit's OAuth endpoints.
// Registered in nuxt.config.ts (serverHandlers).
export default defineEventHandler((event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    setResponseHeader(event, 'Allow', 'GET')
    return oauthJson(event, 405, { error: 'method_not_allowed' })
  }
  return oauthJson(event, 200, authorizationServerMetadata(publicOrigin(event)))
})
