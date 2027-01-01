import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FakeMicrosoft } from './microsoft'

/** The fake Microsoft on a local port, for tests of the built server (NUXT_MAIL_GRAPH_LOGIN/API = origin). */
export async function serveMicrosoft(fake: FakeMicrosoft): Promise<{ origin: string, server: Server }> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const host = req.url!.includes('/oauth2/') ? 'login.test' : 'graph.test'
    const answer = await fake.fetch(`https://${host}${req.url}`, { method: req.method, headers: { Authorization: req.headers.authorization ?? '' }, body: chunks.length === 0 ? undefined : Buffer.concat(chunks).toString() })
    res.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(Buffer.from(await answer.arrayBuffer()))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }
}
