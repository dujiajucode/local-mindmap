import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import test from 'node:test'
import historyModule from '../desktop/history.cjs'
import { readDocument, writeDocument } from '../lib/documents.mjs'

const { createHistory } = historyModule
const original = JSON.stringify({ data: { text: '项目' }, children: [] })
const revised = JSON.stringify({ data: { text: '新计划' }, children: [] })

async function fixture(context) {
  const temporary = await mkdtemp(join(tmpdir(), 'local-mindmap-history-'))
  context.after(() => rm(temporary, { recursive: true, force: true }))
  const directory = join(temporary, 'history')
  const paths = [join(temporary, '甲', '项目.smm'), join(temporary, '乙', '项目.smm')]
  for (const path of paths) {
    await mkdir(dirname(path))
    await writeFile(path, original)
  }
  return { directory, paths, temporary, history: createHistory({ directory, readDocument, writeDocument }) }
}

test('stores and reopens local versions for each canonical file path', async context => {
  const { directory, history, paths, temporary } = await fixture(context)
  const [firstPath, secondPath] = paths
  assert.deepEqual(await history.list(firstPath), [])
  const [first, second, independent] = await Promise.all([
    history.create(firstPath, original),
    history.create(firstPath, revised, ' 覆盖前备份 '),
    history.create(secondPath, revised, '异地项目')
  ])
  assert.equal(first.label, '手动版本')
  assert.equal(second.label, '覆盖前备份')
  const reopened = createHistory({ directory, readDocument, writeDocument })
  const entries = await reopened.list(firstPath)
  assert.deepEqual(new Set(entries), new Set([first, second]))
  assert.ok(entries[0].createdAt >= entries[1].createdAt)
  assert.deepEqual(await reopened.list(secondPath), [independent])
  const snapshot = await reopened.snapshot(firstPath, first.id)
  assert.ok(isAbsolute(snapshot))
  assert.match(snapshot, /\.smm$/)
  assert.equal(await readFile(snapshot, 'utf8'), original)
  assert.equal(await readFile(firstPath, 'utf8'), original)
  await assert.rejects(reopened.snapshot(firstPath, independent.id), { code: 'HISTORY_NOT_FOUND' })
  await assert.rejects(reopened.snapshot(firstPath, `../${second.id}`), { code: 'HISTORY_NOT_FOUND' })
  if (process.platform !== 'win32') {
    const alias = join(temporary, '别名.smm')
    await symlink(firstPath, alias)
    assert.deepEqual(await reopened.list(alias), entries)
  }
})

test('publishes complete snapshots and preserves older versions after a failed write', async context => {
  const { directory, history, paths } = await fixture(context)
  const [path] = paths
  const previous = await history.create(path, original)
  const writing = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const interrupted = createHistory({
    directory, readDocument,
    writeDocument: async (...args) => {
      await writeDocument(...args)
      writing.resolve()
      await finish.promise
      throw Object.assign(new Error('临时写入失败'), { code: 'ENOSPC' })
    }
  })
  const pending = assert.rejects(interrupted.create(path, revised), { code: 'ENOSPC' })
  try {
    await Promise.race([writing.promise, pending])
    assert.deepEqual(await interrupted.list(path), [previous])
  } finally {
    finish.resolve()
    await pending
  }
  const snapshot = await history.snapshot(path, previous.id)
  assert.deepEqual(await readdir(dirname(dirname(snapshot))), [previous.id])
  assert.equal(await readFile(snapshot, 'utf8'), original)
})

test('isolates corrupt metadata and refuses replaced snapshots and symlinks', async context => {
  const { history, paths } = await fixture(context)
  const [path, outside] = paths
  const broken = await history.create(path, original)
  const damaged = await history.create(path, original)
  const valid = await history.create(path, revised)
  const brokenSnapshot = await history.snapshot(path, broken.id)
  const damagedSnapshot = await history.snapshot(path, damaged.id)
  await writeFile(join(dirname(brokenSnapshot), 'metadata.json'), '{')
  await writeFile(damagedSnapshot, revised)
  assert.deepEqual(new Set(await history.list(path)), new Set([damaged, valid]))
  await assert.rejects(history.snapshot(path, broken.id), { code: 'HISTORY_CORRUPT' })
  await assert.rejects(history.snapshot(path, damaged.id), { code: 'HISTORY_CORRUPT' })
  if (process.platform !== 'win32') {
    await rm(damagedSnapshot)
    await symlink(outside, damagedSnapshot)
    assert.deepEqual(await history.list(path), [valid])
    await assert.rejects(history.snapshot(path, damaged.id), { code: 'HISTORY_CORRUPT' })
  }
})
