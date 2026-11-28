import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { link, mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import {
  canonicalDocument, directoryIdentity, failure, inDirectory, readDocument,
  saveDestination, saveFingerprint, writeDocument
} from './lib/documents.mjs'
import { agentRequest, connectionPath, parseConnection, stateDirectory } from './lib/connection.mjs'
import { browserSessions } from './lib/browser-sessions.mjs'
import { editorChunk, hardenEditor } from './lib/editor-bundle.mjs'
import { createTemplate, importMarkdown } from './lib/new-document.mjs'
import { maximumDocumentBytes, prepareAttachmentRebase } from './public/document-data.js'

const { productName } = createRequire(import.meta.url)('./package.json')
const project = fileURLToPath(new URL('.', import.meta.url))
const vendor = join(project, 'vendor')
const protectedChunk = join(vendor, editorChunk)
const dependencyModules = new Map([
  ['/dependencies/dompurify.mjs', new URL(import.meta.resolve('dompurify'))],
  ['/dependencies/katex.mjs', new URL(import.meta.resolve('katex'))]
])
const katexFonts = fileURLToPath(new URL('./fonts/', dependencyModules.get('/dependencies/katex.mjs')))
const token = randomBytes(32).toString('hex')
const desktop = process.argv[2] === '--desktop'
const owner = desktop ? 'desktop' : 'browser'
const browser = browserSessions()
const documents = new Map()
const byPath = new Map()
const reservedPaths = new Map()
const maximumBytes = 1024 * 1024
const host = '127.0.0.1'
const requestedPort = Number(process.env.MINDMAP_PORT ?? '43176')
let assets
let hardenedEditor
let root
let port
let stopping = false
let shutdownTask
const mime = {
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.png': 'image/png',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.json': 'application/json'
}

const origin = () => `http://${host}:${port}`
const documentRoute = id => `/document?id=${id}`
const documentURL = id => `${origin()}${documentRoute(id)}`

function send(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function report(error) {
  if (error.code === 'ENOENT') return { code: 'NOT_FOUND', message: '文件或目录已移动，或者已经关闭。' }
  return { code: error.code ?? 'FAILED', message: error.message ?? '操作失败。' }
}

async function body(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > maximumBytes) throw failure('TOO_LARGE', '请求太大。')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw failure('INVALID_REQUEST', '请求不是有效的 JSON。')
  }
}

async function diskPath(name, directoryRoot = root) {
  if (typeof name !== 'string' || isAbsolute(name)) throw failure('INVALID_PATH', '请选择当前目录中的文件。')
  const actual = await realpath(resolve(directoryRoot, name))
  if (!inDirectory(directoryRoot, actual)) throw failure('INVALID_PATH', '该文件位于已打开目录之外。')
  return actual
}

function createDocument(path, name, loaded, directory) {
  const document = {
    id: randomUUID(), path, name, loaded, directory, identity: loaded?.identity,
    pending: new Map(), browser: desktop ? browserSessions() : null,
    socket: null, ready: false, dirty: false, preparing: false, saving: null, closing: false, grant: null
  }
  documents.set(document.id, document)
  if (path) byPath.set(path, document)
  return document
}

function documentAt(path, identity) {
  return byPath.get(path) ?? (identity && [...documents.values()].find(document => document.identity === identity))
}

function reservationAt(path, identity) {
  return reservedPaths.get(path) ?? (identity && [...reservedPaths.values()].find(grant => grant.identity === identity))
}

function requireAvailablePath(path, identity) {
  if (reservationAt(path, identity)) throw failure('DESTINATION_BUSY', '该位置正在保存或等待确认。')
}

async function register(path) {
  const actual = await canonicalDocument(path)
  if (!desktop) return byPath.get(actual) ?? createDocument(actual, basename(path))
  const initial = byPath.get(actual)
  if (initial) return initial
  requireAvailablePath(actual)
  const [loaded, directory] = await Promise.all([readDocument(actual), directoryIdentity(actual)])
  const existing = documentAt(actual, loaded.identity)
  if (existing) return existing
  requireAvailablePath(actual, loaded.identity)
  if (stopping) throw failure('SERVICE_CLOSING', '思维导图服务正在关闭。')
  return createDocument(actual, basename(actual), loaded, directory)
}

function requireNativePath(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw failure('INVALID_PATH', '请选择完整的文件路径。')
  return path
}

function desktopDocument(id) {
  const document = documents.get(id)
  if (!document || document.closing) throw failure('DOCUMENT_CLOSED', '文档已关闭。')
  return document
}

function desktopURL(document) {
  const { id, path, name } = desktopDocument(document.id)
  const ticket = document.browser.issue(documentRoute(id))
  return { id, path, name, url: `${origin()}/connect#${id}.${ticket}` }
}

function desktopSession(ticket) {
  const parts = typeof ticket === 'string' && /^([a-f0-9-]+)\.([a-f0-9]{64})$/.exec(ticket)
  return parts ? documents.get(parts[1])?.browser.exchange(parts[2]) : null
}

function newDesktopDocument(content, initial = {}) {
  const document = createDocument(null, '未命名', { ...content, fingerprint: null })
  document.initial = initial
  return desktopURL(document)
}

async function readImport(path) {
  const selected = requireNativePath(path)
  if (extname(selected).toLowerCase() !== '.smm') return importMarkdown(selected)
  const actual = await canonicalDocument(selected)
  const imported = await readDocument(actual)
  prepareAttachmentRebase(imported.wrapped ? imported.value.root : imported.value, dirname(actual))?.()
  return imported
}

function isConnected(document) {
  return document.ready && document.socket?.readyState === 1
}

function releaseGrant(grant) {
  if (reservedPaths.get(grant.path) === grant) reservedPaths.delete(grant.path)
}

function cancelGrant(document, id = document.grant?.id) {
  if (document.grant && document.grant.id === id) {
    releaseGrant(document.grant)
    document.grant = null
  }
}

async function prepareSave(document, path) {
  if (!isConnected(document)) throw failure('DOCUMENT_CLOSED', '文档未连接到画布。')
  if (document.preparing || document.saving || document.grant) throw failure('BUSY', '上一笔保存尚未完成。')
  const peer = document.socket
  if (path == null && !document.path) throw failure('INVALID_PATH', '请先选择保存位置。')

  document.preparing = true
  try {
    const target = path == null ? null : await saveDestination(requireNativePath(path))
    const current = !target || target.path === document.path
    const candidate = current
      ? { path: document.path, identity: document.identity, directory: document.directory }
      : target
    const exists = !current && target.exists
    const fingerprint = current ? document.fingerprint : exists
      ? await saveFingerprint(candidate.path, candidate.identity)
      : null

    if (stopping) throw failure('SERVICE_CLOSING', '思维导图服务正在关闭。')
    if (document.closing || document.socket !== peer || !isConnected(document)) {
      throw failure('DOCUMENT_CLOSED', '文档未连接到画布。')
    }
    const conflictingDocument = documentAt(candidate.path, candidate.identity)
    if (conflictingDocument && conflictingDocument !== document) {
      throw failure('DESTINATION_OPEN', '这份文件已在另一个窗口打开。')
    }
    requireAvailablePath(candidate.path, candidate.identity)
    const grant = { ...candidate, id: randomUUID(), peer, fingerprint }
    document.grant = grant
    reservedPaths.set(grant.path, grant)
    return { grant: grant.id, exists, targetPath: candidate.path }
  } finally {
    document.preparing = false
  }
}

async function closeDocument(document) {
  document.closing = true
  cancelGrant(document)
  await document.saving?.catch(() => {})
  document.socket?.terminate()
  if (byPath.get(document.path) === document) byPath.delete(document.path)
  documents.delete(document.id)
}

async function nativeAction(action, input) {
  if (stopping) throw failure('SERVICE_CLOSING', '思维导图服务正在关闭。')
  if (action === 'open') return desktopURL(await register(requireNativePath(input.path)))
  if (action === 'new') return newDesktopDocument(createTemplate(input.template), {
    editRoot: input.template == null || input.template === 'blank' || input.template === 'blank-rich'
  })
  if (action === 'import') return newDesktopDocument(await readImport(input.path), { needsSave: true })
  if (action === 'read-import') {
    const { wrapped, value } = await readImport(input.path)
    return { wrapped, value }
  }
  if (action === 'open-copy') return newDesktopDocument(await readDocument(requireNativePath(input.path)))
  if (action === 'status') {
    const document = desktopDocument(input.id)
    const { id, path, name, dirty, saving } = document
    return { id, path, name, connected: isConnected(document), dirty, saving: Boolean(saving) }
  }
  if (action === 'prepare-save') return prepareSave(desktopDocument(input.id), input.path)
  if (action === 'cancel-save') {
    cancelGrant(desktopDocument(input.id), input.grant)
    return { cancelled: true }
  }
  if (action === 'close') {
    const document = documents.get(input.id)
    if (document && !document.closing) await closeDocument(document)
    return { closed: true }
  }
  throw failure('NOT_FOUND', '找不到该操作。')
}

function browserCall(document, action, input) {
  if (!document || document.closing || !isConnected(document)) {
    throw failure('DOCUMENT_CLOSED', '文档没有在处于连接状态的画布中打开。')
  }
  return new Promise((fulfill, reject) => {
    const requestId = randomUUID()
    const timeout = setTimeout(() => {
      document.pending.delete(requestId)
      reject(failure('EDITOR_TIMEOUT', '画布未及时响应。请先重新读取文档确认结果。'))
    }, 6500)
    document.pending.set(requestId, { fulfill, reject, timeout })
    document.socket.send(JSON.stringify({ type: 'request', action, input, requestId }), error => {
      if (!error) return
      clearTimeout(timeout)
      document.pending.delete(requestId)
      reject(error)
    })
  })
}

async function agent(action, input) {
  if (action === 'status') return { url: origin(), root, browserLogin: !desktop, owner }
  if (stopping) throw failure('SERVICE_CLOSING', '思维导图服务正在关闭。')
  if (action === 'list') {
    return { documents: [...documents.values()].filter(document => !document.closing && isConnected(document)).map(document => ({
      id: document.id, name: document.name, path: document.path
    })) }
  }
  if (['read', 'find', 'apply'].includes(action)) return browserCall(documents.get(input.documentId), action, input)
  if (desktop) throw failure('NOT_FOUND', '找不到该操作。')
  if (action === 'workspace') {
    const directory = await realpath(input.path)
    if (!(await stat(directory)).isDirectory()) throw failure('INVALID_PATH', '请选择目录。')
    root = directory
    return { url: origin(), root }
  }
  if (action === 'open') {
    const document = await register(input.path)
    return { url: documentURL(document.id) }
  }
  if (action === 'browser') {
    const document = input.path == null ? null : await register(input.path)
    const path = document ? documentRoute(document.id) : '/'
    return { url: `${origin()}/connect#${browser.issue(path)}` }
  }
  throw failure('NOT_FOUND', '找不到该操作。')
}

function page(view) {
  const editor = view === 'document'
  const styles = editor ? assets.filter(asset => asset.endsWith('.css')).map(asset => `<link rel="stylesheet" href="${asset}">`).join('') : ''
  const scripts = editor ? assets.filter(asset => asset.endsWith('.js')).map(asset => `<script defer src="${asset}"></script>`).join('') : ''
  const brand = `<h1 class="library-brand"><img src="/sizhi-icon.svg" width="44" height="44" alt=""><img src="/sizhi-wordmark.svg" width="88" height="40" alt="${productName}"></h1>`
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${desktop && editor ? '<meta name="local-mindmap-desktop" content="true">' : ''}
<title>${productName}</title>
<link rel="icon" type="image/png" href="/sizhi-icon.png"><link rel="icon" type="image/svg+xml" href="/sizhi-icon.svg">
${styles}<link rel="stylesheet" href="/host.css">
${view === 'connect' ? `<body class="library"><main>${brand}<p id="status" role="status">正在连接…</p><script type="module" src="/connect.js"></script></main>` :
    editor ? `<body class="editor"><header class="document-bar">${desktop ? '' : '<a href="/">文件</a>'}<strong id="document-name">正在打开…</strong><span id="status" role="status"></span><button id="copy" hidden>下载副本</button><button id="save" disabled>保存</button></header><div id="app"></div>
<script src="/editor-mode.js"></script>${scripts}<script defer type="module" src="/editor.js"></script>` :
    `<body class="library"><main>${brand}<p id="directory"></p><ul id="files"></ul><p id="status" role="status"></p><script type="module" src="/library.js"></script></main>`}
</body></html>`
}

const http = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  if (request.headers.host !== `${host}:${port}`) return send(response, { message: 'Invalid host' }, 403)
  const url = new URL(request.url, origin())
  try {
    if (request.method === 'POST' && url.pathname.startsWith('/agent/')) {
      if (request.headers.authorization !== `Bearer ${token}` || request.headers.origin) {
        return send(response, { message: 'Invalid agent credentials' }, 403)
      }
      response.setHeader('X-Mindmap-Owner', owner)
      const requestedOwner = request.headers['x-mindmap-owner']
      if (requestedOwner && requestedOwner !== owner) {
        return send(response, { code: 'EDITOR_UNAVAILABLE', message: '当前运行的思枝版本与连接配置不匹配。' }, 409)
      }
      return send(response, await agent(url.pathname.slice('/agent/'.length), await body(request)))
    }
    if (stopping) throw failure('SERVICE_CLOSING', '思维导图服务正在关闭。')
    if (request.method === 'POST' && url.pathname === '/api/session') {
      if (request.headers.origin !== origin()) return send(response, { message: 'Invalid origin' }, 403)
      const { ticket } = await body(request)
      const session = desktop ? desktopSession(ticket) : browser.exchange(ticket)
      return session ? send(response, session) : send(response, { message: '打开链接已失效，请用启动器重新打开。' }, 403)
    }
    if (desktop && ['/', '/api/open', '/api/files'].includes(url.pathname)) return send(response, { message: 'Not found' }, 404)
    if (['/api/open', '/api/files'].includes(url.pathname) && !browser.accepts(request.headers['x-mindmap-session'])) {
      return send(response, { message: '请从启动器打开思枝，或在终端运行 npm run web。' }, 403)
    }
    if (request.method === 'POST' && url.pathname === '/api/open') {
      if (request.headers.origin !== origin()) return send(response, { message: 'Invalid origin' }, 403)
      const { path } = await body(request)
      const selected = await diskPath(path)
      const document = await register(selected)
      return send(response, { url: documentURL(document.id) })
    }
    if (request.method !== 'GET') return send(response, { message: 'Method not allowed' }, 405)
    if (url.pathname === '/api/files') {
      const workspace = root
      const directory = await diskPath(url.searchParams.get('dir') ?? '', workspace)
      const entries = await readdir(directory, { withFileTypes: true })
      return send(response, {
        directory,
        parent: directory === workspace ? null : relative(workspace, resolve(directory, '..')),
        entries: entries.filter(entry => !entry.name.startsWith('.') &&
          (entry.isDirectory() || (entry.isFile() && extname(entry.name).toLowerCase() === '.smm')))
          .map(entry => ({
            name: entry.name, path: relative(workspace, join(directory, entry.name)), directory: entry.isDirectory()
          }))
          .sort((left, right) => Number(right.directory) - Number(left.directory) || left.name.localeCompare(right.name))
      })
    }
    if (['/', '/document', '/connect'].includes(url.pathname)) {
      response.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' ws://${host}:${port} blob: data:; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`)
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return response.end(page(url.pathname.slice(1)))
    }
    if (dependencyModules.has(url.pathname)) {
      const bytes = await readFile(dependencyModules.get(url.pathname))
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      return response.end(bytes)
    }
    const name = decodeURIComponent(url.pathname).slice(1)
    const font = /^katex\/fonts\/(KaTeX_[\w-]+\.(?:woff2?|ttf))$/.exec(name)?.[1]
    const base = font ? katexFonts : name.startsWith('dist/') ? vendor : join(project, 'public')
    const path = resolve(base, font ?? name)
    const type = mime[extname(path)]
    if (!inDirectory(base, path) || !type) return send(response, { message: 'Not found' }, 404)
    const bytes = path === protectedChunk ? hardenedEditor : await readFile(path)
    response.writeHead(200, { 'Content-Type': type })
    response.end(bytes)
  } catch (error) {
    const info = report(error)
    send(response, info, info.code === 'NOT_FOUND' ? 404 : 409)
  }
})

const sockets = new WebSocketServer({
  noServer: true, maxPayload: 2 * maximumDocumentBytes + 1024, handleProtocols: () => 'local-mindmap'
})
http.on('upgrade', (request, socket, head) => {
  const id = /^\/editor\/([a-f0-9-]+)$/.exec(request.url)?.[1]
  const document = documents.get(id)
  const protocols = request.headers['sec-websocket-protocol']?.split(',').map(value => value.trim()) ?? []
  const sessions = desktop ? document?.browser : browser
  if (stopping || request.headers.host !== `${host}:${port}` || request.headers.origin !== origin() ||
      !document || document.closing || protocols.length !== 2 || protocols[0] !== 'local-mindmap' ||
      !sessions?.accepts(protocols[1])) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    return
  }
  sockets.handleUpgrade(request, socket, head, peer => attach(document, peer))
})

function commitSave(document, peer, message) {
  if (stopping || document.closing || !document.ready) throw failure('DOCUMENT_CLOSED', '文档已关闭。')
  if (document.saving) throw failure('BUSY', '上一笔保存尚未完成。')
  if (typeof message.source !== 'string') throw failure('INVALID_REQUEST', '没有收到可保存的导图。')
  const grant = document.grant
  if (desktop && (!grant || grant.id !== message.grant || grant.peer !== peer)) {
    throw failure('INVALID_SAVE_GRANT', '保存确认已失效。请重新保存。')
  }
  document.grant = null
  const target = grant ?? document
  const task = writeDocument(target.path, message.source, target.fingerprint, {
    expectedIdentity: desktop ? target.identity : undefined,
    expectedDirectory: target.directory
  }).then(saved => {
    if (desktop) {
      if (document.path !== target.path) {
        if (byPath.get(document.path) === document) byPath.delete(document.path)
        document.path = target.path
        document.name = basename(target.path)
        document.directory = target.directory
        document.loaded = null
        byPath.set(document.path, document)
      }
      document.identity = saved.identity
    }
    document.fingerprint = saved.fingerprint
    return { sanitized: saved.sanitized, ...(desktop ? { path: document.path, name: document.name } : {}) }
  }).finally(() => {
    if (grant) releaseGrant(grant)
    document.saving = null
    if (peer.readyState !== 1 && document.socket === peer) document.socket = null
  })
  document.saving = task
  return task
}

async function attach(document, peer) {
  peer.on('error', () => peer.terminate())
  const reply = message => {
    if (peer.readyState === 1) peer.send(JSON.stringify(message))
  }
  if (document.socket) {
    reply({ type: 'unavailable', message: '该文件已在另一个标签页中打开。请切换过去，或关闭旧标签页后刷新。' })
    peer.close()
    return
  }
  document.socket = peer
  peer.on('close', () => {
    if (document.socket !== peer) return
    document.ready = false
    cancelGrant(document)
    for (const item of document.pending.values()) {
      clearTimeout(item.timeout)
      item.reject(failure('DOCUMENT_CLOSED', '文档已关闭。请重新读取打开的文档列表。'))
    }
    document.pending.clear()
    if (!document.saving) document.socket = null
  })
  try {
    const loaded = document.loaded ?? await readDocument(document.path)
    if (desktop && document.path && !document.loaded) document.directory = await directoryIdentity(document.path)
    if (peer.readyState !== 1) return
    if (document.path) document.loaded = null
    document.fingerprint = loaded.fingerprint
    document.identity = loaded.identity
    document.dirty = false
    peer.on('message', async bytes => {
      let message
      try {
        message = JSON.parse(bytes.toString())
        if (message.type === 'ready') document.ready = true
        if (desktop && message.type === 'state' && document.ready && typeof message.dirty === 'boolean') {
          document.dirty = message.dirty
        }
        if (message.type === 'result') {
          const pending = document.pending.get(message.requestId)
          if (!pending) return
          clearTimeout(pending.timeout)
          document.pending.delete(message.requestId)
          if (message.error) pending.reject(failure(message.error.code, message.error.message))
          else pending.fulfill(message.result)
        }
        if (message.type === 'save') {
          const saved = await commitSave(document, peer, message)
          reply({ type: 'saved', requestId: message.requestId, ...saved })
        }
      } catch (error) {
        if (message?.type === 'save') reply({ type: 'saved', requestId: message.requestId, error: report(error) })
      }
    })
    reply({ type: 'open', id: document.id, name: document.name, path: document.path,
      wrapped: loaded.wrapped, value: loaded.value, session: randomUUID(), ...document.initial })
  } catch (error) {
    reply({ type: 'unavailable', message: report(error).message })
    peer.close()
  }
}

function readRecord(path) {
  return readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
}

function unlinkRecord(path) {
  return unlink(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
}

async function hasService(record) {
  const target = parseConnection(record)
  if (!target || target.port === port) return false
  try {
    const status = await agentRequest('status', {}, target)
    return status?.url === `http://${host}:${target.port}`
  } catch (error) {
    if (error.cause?.name !== 'TimeoutError' || !Number.isInteger(target.pid) || target.pid <= 0) return false
    try {
      process.kill(target.pid, 0)
      return true
    } catch (signalError) {
      return signalError.code === 'EPERM'
    }
  }
}

function serviceInUse() {
  return failure('SERVICE_IN_USE', '已有思维导图服务在运行。请保存并关闭后重试。')
}

async function claimRecord(temporary, path) {
  try {
    await link(temporary, path)
    return
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const previous = await readRecord(path)
  if (await hasService(previous)) throw serviceInUse()
  if (previous == null) {
    await link(temporary, path).catch(error => {
      if (error.code === 'EEXIST') throw serviceInUse()
      throw error
    })
    return
  }
  const stamp = createHash('sha256').update(path).update('\0').update(previous).digest('hex')
  const guard = join(stateDirectory, `.claim-${stamp}`)
  await claimRecord(temporary, guard)
  try {
    const current = await readRecord(path)
    if (current === previous) await unlinkRecord(path)
    else if (current !== null) throw serviceInUse()
    await link(temporary, path).catch(error => {
      if (error.code === 'EEXIST') throw serviceInUse()
      throw error
    })
  } finally {
    await unlinkRecord(guard)
  }
}

function sendIPC(message) {
  return new Promise(fulfill => {
    if (process.connected) process.send(message, () => fulfill())
    else fulfill()
  })
}

async function start() {
  if (desktop && !process.connected) throw failure('HOST_REQUIRED', '请从思维导图桌面客户端启动服务。')
  if (!desktop) root = await realpath(process.argv[2] ?? join(project, 'examples'))
  const [manifest, editor] = await Promise.all([
    readFile(join(vendor, 'assets.json'), 'utf8').then(JSON.parse),
    readFile(protectedChunk)
  ]).catch(error => {
    if (error.code === 'ENOENT') throw failure('MISSING_ASSETS', desktop
      ? '桌面客户端缺少编辑器资源。请重新安装。'
      : '请先运行 npm run setup 下载编辑器资源。')
    throw error
  })
  assets = manifest.assets
  hardenedEditor = hardenEditor(editor)
  if (stopping) return

  await new Promise((fulfill, reject) => {
    http.once('error', reject)
    http.listen(requestedPort, host, () => {
      http.off('error', reject)
      fulfill()
    })
  }).catch(error => {
    if (error.code === 'EADDRINUSE') throw serviceInUse()
    throw error
  })
  port = http.address().port
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 })
  const temporary = `${connectionPath}.${process.pid}.${randomUUID()}`
  await writeFile(temporary, JSON.stringify({ port, token, owner, pid: process.pid }), { flag: 'wx', mode: 0o600 })
  try {
    if (!stopping) await claimRecord(temporary, connectionPath)
  } finally {
    await unlinkRecord(temporary)
  }
  if (stopping) return
  if (desktop) await sendIPC({ type: 'ready', origin: origin() })
  else console.log(`${productName}已启动 ${origin()}`)
}

async function finishShutdown(requestId) {
  try {
    await startupTask.catch(() => {})
    for (const document of documents.values()) cancelGrant(document)
    await Promise.allSettled([...documents.values()].map(document => document.saving))
    for (const peer of sockets.clients) peer.terminate()
    try {
      const active = parseConnection(await readRecord(connectionPath))
      if (active?.token === token) await unlinkRecord(connectionPath)
    } finally {
      if (http.listening) {
        await new Promise(fulfill => {
          http.close(fulfill)
          http.closeAllConnections()
        })
      }
    }
    if (requestId) await sendIPC({ type: 'response', requestId, result: { shutdown: true } })
  } catch (error) {
    process.exitCode = 1
    if (requestId) await sendIPC({ type: 'response', requestId, error: report(error) })
    else console.error(report(error).message)
  } finally {
    if (process.connected) process.disconnect()
  }
}

function shutdown(requestId) {
  if (!shutdownTask) {
    stopping = true
    shutdownTask = finishShutdown(requestId)
  }
  return shutdownTask
}

async function receiveNative(message) {
  if (typeof message?.requestId !== 'string') return
  const { requestId, action, input = {} } = message
  if (action === 'shutdown' && !stopping) return shutdown(requestId)
  const response = { type: 'response', requestId }
  try {
    response.result = await nativeAction(action, input)
  } catch (error) {
    response.error = report(error)
  }
  await sendIPC(response)
}

if (desktop) {
  process.on('message', receiveNative)
  process.once('disconnect', () => shutdown())
}
process.once('SIGTERM', () => shutdown())
process.once('SIGINT', () => shutdown())
const startupTask = start()
try {
  await startupTask
} catch (error) {
  process.exitCode = 1
  if (desktop && process.connected) await sendIPC({ type: 'startup-error', error: report(error) })
  else console.error(report(error).message)
  await shutdown()
}
