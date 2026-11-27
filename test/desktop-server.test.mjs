import assert from 'node:assert/strict'
import { execFile, fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { on, once } from 'node:events'
import { access, chmod, link, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import WebSocket from 'ws'
import { agentRequest } from '../lib/connection.mjs'
import { editorChunk } from '../lib/editor-bundle.mjs'

const project = path => fileURLToPath(new URL(`../${path}`, import.meta.url))
const example = text => JSON.stringify({ root: { data: { text }, children: [] } })
const run = promisify(execFile)

async function nextEvent(source, event, decode = value => value, accept = () => true) {
  for await (const [value] of on(source, event, { signal: AbortSignal.timeout(5000) })) {
    const message = decode(value)
    if (accept(message)) return message
  }
}

async function setup(context) {
  try {
    await access(project(`vendor/${editorChunk}`))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    context.skip('run npm run setup to prepare the editor assets')
    return null
  }
  const directory = await mkdtemp(join(tmpdir(), 'mindmap-desktop-test-'))
  const state = join(directory, 'connection.json')
  const env = { ...process.env, MINDMAP_STATE_DIR: directory, MINDMAP_PORT: '0', MINDMAP_NO_BROWSER: '1' }
  const services = []
  context.after(async () => {
    for (const { child } of services) child.kill('SIGKILL')
    await Promise.all(services.map(service => service.exit))
    await rm(directory, { recursive: true, force: true })
  })
  return {
    directory, state, env,
    async connection() { return JSON.parse(await readFile(state, 'utf8')) },
    start(desktop = true) {
      const child = fork(project('server.mjs'), desktop ? ['--desktop'] : [], { env, silent: true })
      child.stderr.resume()
      const service = {
        child,
        exit: once(child, 'exit'),
        started: desktop ? nextEvent(child, 'message') : nextEvent(child.stdout, 'data', text => text.toString()),
        async request(action, input) {
          const requestId = randomUUID()
          const result = nextEvent(child, 'message', value => value,
            message => message.type === 'response' && message.requestId === requestId)
          child.send({ requestId, action, input })
          const response = await result
          if (response.error) throw Object.assign(new Error(response.error.message), response.error)
          return response.result
        }
      }
      services.push(service)
      return service
    }
  }
}

function exchange(url) {
  const { origin, hash } = new URL(url)
  return fetch(`${origin}/api/session`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket: hash.slice(1) })
  })
}

function connect(origin, id, session) {
  return new WebSocket(`${origin.replace('http:', 'ws:')}/editor/${id}`, ['local-mindmap', session], { origin })
}

async function openEditor(entry) {
  const { origin } = new URL(entry.url)
  const response = await exchange(entry.url)
  assert.equal(response.status, 200)
  const { session, path } = await response.json()
  const peer = connect(origin, new URL(path, origin).searchParams.get('id'), session)
  const opened = await nextEvent(peer, 'message', message => JSON.parse(message))
  assert.equal(opened.type, 'open')
  peer.send(JSON.stringify({ type: 'ready' }))
  return { peer, opened, session }
}

async function save(peer, source, grant) {
  const requestId = randomUUID()
  const result = nextEvent(peer, 'message', message => JSON.parse(message),
    message => message.type === 'saved' && message.requestId === requestId)
  peer.send(JSON.stringify({ type: 'save', requestId, source, grant }))
  return result
}

async function waitForStatus(service, id, accept) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await service.request('status', { id })
    if (accept(status)) return status
    await delay(10)
  }
  assert.fail('editor state was not received')
}

async function desktopMcpList(env) {
  const client = new Client({ name: 'mindmap-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath, args: [project('mcp.mjs'), '--desktop'], env
  })
  try {
    await client.connect(transport)
    return await client.callTool({ name: 'list_open_documents', arguments: {} })
  } finally {
    await client.close()
  }
}

test('desktop sessions bind native file grants to their document and protect the approved disk version', { timeout: 15000 }, async context => {
  const fixture = await setup(context)
  if (!fixture) return
  const service = fixture.start()
  const { type, origin } = await service.started
  assert.equal(type, 'ready')
  const connection = await fixture.connection()
  const source = example('桌面保存')
  assert.equal((await agentRequest('status', {}, connection)).owner, 'desktop')
  await assert.rejects(agentRequest('browser', {}, connection), { code: 'NOT_FOUND' })
  assert.equal((await fetch(`${origin}/api/files`)).status, 404)

  const first = await service.request('new')
  const second = await service.request('new')
  const editor = await openEditor(first)
  const other = await openEditor(second)
  assert.equal(editor.opened.path, null)
  assert.equal((await exchange(first.url)).status, 403)
  const crossDocument = connect(origin, second.id, editor.session)
  const [denied] = await once(crossDocument, 'error')
  assert.match(denied.message, /403/)

  editor.peer.send(JSON.stringify({ type: 'state', dirty: true }))
  await waitForStatus(service, first.id, status => status.connected && status.dirty)
  await waitForStatus(service, second.id, status => status.connected)
  const mcpBefore = await desktopMcpList(fixture.env)
  assert.equal(mcpBefore.structuredContent.documents.find(document => document.id === first.id).path, null)

  const path = join(fixture.directory, '文档.smm')
  const pending = await service.request('prepare-save', { id: first.id, path })
  assert.equal(pending.exists, false)
  await assert.rejects(service.request('prepare-save', { id: second.id, path }), { code: 'DESTINATION_BUSY' })
  assert.equal((await save(other.peer, source, pending.grant)).error.code, 'INVALID_SAVE_GRANT')
  assert.equal((await save(editor.peer, source, pending.grant)).name, '文档.smm')
  assert.equal(await readFile(path, 'utf8'), source)
  assert.equal((await service.request('open', { path })).id, first.id)
  await assert.rejects(service.request('prepare-save', { id: second.id, path }), { code: 'DESTINATION_OPEN' })
  assert.equal((await save(editor.peer, source, pending.grant)).error.code, 'INVALID_SAVE_GRANT')

  const alias = join(fixture.directory, '同一文件.smm')
  await link(path, alias)
  assert.equal((await service.request('open', { path: alias })).id, first.id)
  const original = await service.request('prepare-save', { id: first.id, path })
  assert.equal(original.exists, false)
  await service.request('cancel-save', { id: first.id, grant: original.grant })
  assert.equal((await save(editor.peer, source, original.grant)).error.code, 'INVALID_SAVE_GRANT')

  const aliasTarget = await service.request('prepare-save', { id: first.id, path: alias })
  assert.equal(aliasTarget.exists, true)
  const aliasSource = example('硬链接另存')
  assert.equal((await save(editor.peer, aliasSource, aliasTarget.grant)).name, '同一文件.smm')
  assert.equal(await readFile(path, 'utf8'), source)
  assert.equal(await readFile(alias, 'utf8'), aliasSource)
  assert.equal((await service.request('open', { path: alias })).id, first.id)
  assert.notEqual((await service.request('open', { path })).id, first.id)

  if (process.platform !== 'win32') {
    await chmod(alias, 0o660)
    const writable = await service.request('prepare-save', { id: first.id })
    assert.equal((await save(editor.peer, aliasSource, writable.grant)).name, '同一文件.smm')
    assert.equal((await stat(alias)).mode & 0o777, 0o660)
    if (process.getuid() !== 0) {
      await chmod(alias, 0o440)
      const readOnly = await service.request('prepare-save', { id: first.id })
      assert.equal((await save(editor.peer, example('未写入'), readOnly.grant)).error.code, 'EACCES')
      assert.equal(await readFile(alias, 'utf8'), aliasSource)
    }
  }

  const otherPath = join(fixture.directory, '另存为.smm')
  const stale = await service.request('prepare-save', { id: first.id, path: otherPath })
  await writeFile(otherPath, example('外部版本'))
  assert.equal((await save(editor.peer, source, stale.grant)).error.code, 'DISK_CONFLICT')
  assert.equal(await readFile(otherPath, 'utf8'), example('外部版本'))
  const overwrite = await service.request('prepare-save', { id: first.id, path: otherPath })
  assert.equal(overwrite.exists, true)
  const replacement = join(fixture.directory, 'replacement')
  await writeFile(replacement, example('外部版本'))
  await rename(replacement, otherPath)
  assert.equal((await save(editor.peer, source, overwrite.grant)).error.code, 'DISK_CONFLICT')
  const retry = await service.request('prepare-save', { id: first.id, path: otherPath })
  assert.equal((await save(editor.peer, source, retry.grant)).name, '另存为.smm')
  assert.equal((await service.request('status', { id: first.id })).name, '另存为.smm')
  assert.equal((await service.request('open', { path: otherPath })).id, first.id)
  assert.notEqual((await service.request('open', { path })).id, first.id)

  const disconnected = once(editor.peer, 'close')
  editor.peer.close()
  await disconnected
  const status = await waitForStatus(service, first.id, value => !value.connected)
  assert.equal(status.dirty, true)
  await service.request('close', { id: first.id })
  await assert.rejects(service.request('status', { id: first.id }), { code: 'DOCUMENT_CLOSED' })
  assert.deepEqual(await service.request('shutdown'), { shutdown: true })
  assert.deepEqual(await service.exit, [0, null])
  await assert.rejects(access(fixture.state), { code: 'ENOENT' })
})

test('the connection has one owner across ports and legacy browser saving stays compatible', { timeout: 15000 }, async context => {
  const fixture = await setup(context)
  if (!fixture) return
  await writeFile(fixture.state, 'stale connection')
  const contenders = [fixture.start(), fixture.start()]
  const started = await Promise.all(contenders.map(service => service.started))
  const winner = started.findIndex(message => message.type === 'ready')
  assert.notEqual(winner, -1)
  assert.deepEqual(started[1 - winner].error?.code, 'SERVICE_IN_USE')
  const service = contenders[winner]
  const connection = await fixture.connection()
  assert.equal(connection.pid, service.child.pid)
  await assert.rejects(run(process.execPath, [project('scripts/launch.mjs')], { env: fixture.env }), /桌面客户端正在运行/)
  service.child.disconnect()
  assert.deepEqual(await service.exit, [0, null])
  await assert.rejects(access(fixture.state), { code: 'ENOENT' })

  const legacy = fixture.start(false)
  await legacy.started
  const browser = await fixture.connection()
  assert.equal(browser.owner, 'browser')
  const oldRecord = { port: browser.port, token: browser.token }
  await writeFile(fixture.state, JSON.stringify(oldRecord))
  const rejected = fixture.start()
  assert.equal((await rejected.started).error?.code, 'SERVICE_IN_USE')
  assert.deepEqual(await rejected.exit, [1, null])
  assert.deepEqual(await fixture.connection(), oldRecord)
  const { root } = await agentRequest('status', {}, browser)
  await assert.rejects(agentRequest('workspace', { path: fixture.directory }, browser, { owner: 'desktop' }),
    { code: 'EDITOR_UNAVAILABLE' })
  assert.equal((await agentRequest('status', {}, browser)).root, root)
  const result = await desktopMcpList(fixture.env)
  assert.equal(result.isError, true)
  assert.equal(JSON.parse(result.content[0].text).code, 'DESKTOP_NOT_RUNNING')
  const path = join(fixture.directory, '浏览器.smm')
  await writeFile(path, example('旧版'))
  const entry = await agentRequest('browser', { path }, browser)
  const editor = await openEditor(entry)
  const source = example('浏览器保存')
  const saved = await save(editor.peer, source)
  assert.equal(saved.sanitized, false)
  assert.equal(saved.path, undefined)
  assert.equal(await readFile(path, 'utf8'), source)
  legacy.child.kill('SIGTERM')
  assert.deepEqual(await legacy.exit, [0, null])
})

test('a stale connection can be reclaimed after its PID is reused', { timeout: 15000 }, async context => {
  const fixture = await setup(context)
  if (!fixture) return
  const original = fixture.start()
  assert.equal((await original.started).type, 'ready')
  const stale = await fixture.connection()
  await original.request('shutdown')
  assert.deepEqual(await original.exit, [0, null])
  await writeFile(fixture.state, JSON.stringify({ ...stale, pid: process.pid }))

  const replacement = fixture.start()
  assert.equal((await replacement.started).type, 'ready')
  const current = await fixture.connection()
  assert.equal(current.pid, replacement.child.pid)
  assert.notEqual(current.token, stale.token)
  assert.equal((await agentRequest('status', {}, current)).owner, 'desktop')
  await replacement.request('shutdown')
  assert.deepEqual(await replacement.exit, [0, null])
  await assert.rejects(access(fixture.state), { code: 'ENOENT' })
})
