/**
 * The body of a public form, but at most limit + 1 bytes (one more than allowed marks it as too
 * large), so a stranger cannot fill the memory.
 */
export async function readCapped(request: AsyncIterable<unknown>, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = chunk as Buffer
    if (size <= limit) chunks.push(buffer.subarray(0, limit + 1 - size))
    size += buffer.length
  }
  return Buffer.concat(chunks)
}
