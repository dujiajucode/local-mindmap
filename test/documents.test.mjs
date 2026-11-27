import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseDocument, readDocument, saveDestination, saveFingerprint, writeArtifact, writeDocument } from '../lib/documents.mjs'

const bare = JSON.stringify({ data: { text: '图' }, children: [] })
const wrapped = JSON.stringify({ root: { data: { text: '图', uid: 'root' } }, futureField: true })

test('accepts bare and wrapped upstream JSON and rejects duplicate IDs', () => {
  assert.equal(parseDocument(bare).wrapped, false)
  assert.deepEqual(parseDocument(wrapped), { wrapped: true, value: JSON.parse(wrapped) })
  assert.throws(() => parseDocument(JSON.stringify({
    data: { text: '图', uid: 'root' },
    children: [{ data: { text: '重复', uid: 'root' } }]
  })), { code: 'INVALID_UID' })
})

test('preserves an external edit when save sees a different fingerprint', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mindmap-document-test-'))
  try {
    const path = join(dir, '项目.smm')
    await writeFile(path, bare)
    const opened = await readDocument(path)
    await writeFile(path, wrapped)
    await assert.rejects(writeDocument(path, bare, opened.fingerprint), { code: 'DISK_CONFLICT' })
    assert.equal(await readFile(path, 'utf8'), wrapped)
    const disk = await readDocument(path)
    await writeDocument(path, bare, disk.fingerprint)
    assert.equal(await readFile(path, 'utf8'), bare)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('preserves text, formatting and formulas while cleaning document content', () => {
  const result = parseDocument(JSON.stringify({
    data: {
      text: '预算 < 50 & 收入',
      hyperlink: 'ftp://example.invalid/file',
      generalization: {
        richText: true,
        text: '<p style="color: red; position: fixed"><strong>概要</strong><button>普通文字</button></p>'
      }
    },
    children: [{
      data: {
        richText: true,
        text: '<p><span class="ql-formula extra" data-value="x^2"><math><msup><mi>x</mi><mn>2</mn></msup></math></span></p>',
        hyperlink: 'https://example.invalid/guide',
        note: '**备注**'
      }
    }]
  })).value
  assert.equal(result.data.text, '预算 < 50 & 收入')
  assert.equal(result.data.hyperlink, '')
  assert.match(result.data.generalization.text, /<strong>概要<\/strong>/)
  assert.doesNotMatch(result.data.generalization.text, /button|position/)
  assert.match(result.children[0].data.text, /class="ql-formula" data-value="x\^2"><math><msup>/)
  assert.equal(result.children[0].data.hyperlink, 'https://example.invalid/guide')
  assert.equal(result.children[0].data.note, '**备注**')
})

test('bounds document reads and nesting and checks protected property names', async () => {
  let tree = { data: { text: '根' } }
  for (let level = 0; level < 130; level += 1) tree = { data: { text: '分支' }, children: [tree] }
  assert.throws(() => parseDocument(JSON.stringify(tree)), { code: 'TOO_LARGE' })
  const reserved = JSON.stringify({ data: { text: '根', uid: 'toString' } })
  assert.throws(() => parseDocument(reserved), { code: 'INVALID_UID' })
  const directory = await mkdtemp(join(tmpdir(), 'mindmap-document-limit-'))
  try {
    const path = join(directory, 'large.smm')
    await writeFile(path, '')
    await truncate(path, 32 * 1024 * 1024 + 1)
    await assert.rejects(readDocument(path), { code: 'TOO_LARGE' })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('writes binary exports without clobbering or crossing the selected extension', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mindmap-artifact-test-'))
  try {
    const path = join(directory, 'export.png')
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff])
    const initial = await saveDestination(path, '.png')
    const options = { expectedIdentity: initial.identity, expectedDirectory: initial.directory }
    assert.equal(initial.exists, false)
    await writeArtifact(initial.path, bytes, null, options)
    await assert.rejects(writeArtifact(initial.path, Buffer.from('collision'), null, options), { code: 'DISK_CONFLICT' })
    assert.deepEqual(await readFile(path), bytes)

    const existing = await saveDestination(path, '.png')
    const baseline = await saveFingerprint(existing.path, existing.identity)
    await assert.rejects(saveFingerprint(existing.path, existing.identity, { maximumBytes: 4 }), { code: 'TOO_LARGE' })
    await assert.rejects(writeArtifact(existing.path, bytes, baseline, { maximumBytes: 4 }), { code: 'TOO_LARGE' })
    if (process.platform !== 'win32') {
      const document = join(directory, 'graph.smm')
      await writeFile(document, bare)
      const alias = join(directory, 'alias.png')
      await symlink(document, alias)
      await assert.rejects(saveDestination(alias, '.png'), { code: 'INVALID_FILE' })
      assert.equal(await readFile(document, 'utf8'), bare)
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
