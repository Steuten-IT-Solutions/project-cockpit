import { protectedResourceMetadata } from '../lib/mcp/oauth'

// GET /.well-known/oauth-protected-resource and …/mcp (RFC 9728): tells Claude where to get a
// token for /mcp. Registered in nuxt.config.ts (serverHandlers), because Nitro does not scan
// directories whose name starts with a dot.
export default defineEventHandler((event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    setResponseHeader(event, 'Allow', 'GET')
    return oauthJson(event, 405, { error: 'method_not_allowed' })
  }
  return oauthJson(event, 200, protectedResourceMetadata(publicOrigin(event)))
})
