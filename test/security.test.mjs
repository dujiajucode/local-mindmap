import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Script } from 'node:vm'
import { browserSessions } from '../lib/browser-sessions.mjs'
import { editorChunk, hardenEditor, removeEditorStatistics } from '../lib/editor-bundle.mjs'

test('browser launch credentials are single-use and expire', () => {
  let now = 0
  const sessions = browserSessions(() => now)
  const other = browserSessions()
  const key = sessions.issue('/document?id=example')
  assert.equal(sessions.accepts(key), false)
  const granted = sessions.exchange(key)
  assert.equal(granted.path, '/document?id=example')
  assert.equal(sessions.accepts(granted.session), true)
  assert.equal(other.accepts(granted.session), false)
  assert.equal(sessions.exchange(key), null)
  const expired = sessions.issue('/')
  now = 60_000
  assert.equal(sessions.exchange(expired), null)
})

test('the editor security adapter fails closed for unmatched bundle bytes', () => {
  assert.throws(() => hardenEditor(Buffer.from('unexpected bytes')), /校验失败/)
})

test('initialized editor assets contain no usage statistics code after hardening', async context => {
  const bytes = await readFile(new URL(`../vendor/${editorChunk}`, import.meta.url)).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!bytes) return context.skip('run npm run setup to prepare the editor assets')
  const cleanBytes = Buffer.from(removeEditorStatistics(bytes))
  const served = hardenEditor(cleanBytes)
  assert.equal(hardenEditor(bytes), served)
  assert.doesNotMatch(served, /google-analytics\.com|UA-129966929-1|usageStatistics|sdk\.51\.la|LA_COLLECT/i)
  assert.doesNotThrow(() => new Script(served))
})
