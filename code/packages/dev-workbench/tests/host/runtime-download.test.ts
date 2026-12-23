import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { downloadFile } from '../../src/host/runtime/download.ts'

it('does not expose a partial runtime archive under its final cache name', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-archive-test-'))
  const archive = join(root, 'runtime.tar.gz')
  let body!: ReadableStreamDefaultController<Uint8Array>
  let sawChunk!: () => void
  const started = new Promise<void>(resolve => { sawChunk = resolve })
  const stream = new ReadableStream<Uint8Array>({ start: controller => { body = controller } })
  const downloading = downloadFile('https://example.invalid/runtime', archive, {
    retries: 1,
    fetchImpl: async () => new Response(stream, { headers: { 'content-length': '6' } }),
    onProgress: bytes => { if (bytes === 3) sawChunk() },
  })
  const encode = new TextEncoder()
  try {
    body.enqueue(encode.encode('abc'))
    await started
    const publishedWhileReceiving = existsSync(archive)
    body.enqueue(encode.encode('def'))
    body.close()
    await downloading
    expect(await readFile(archive, 'utf8')).toBe('abcdef')
    expect(await readdir(root)).toEqual(['runtime.tar.gz'])
    expect(publishedWhileReceiving).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
