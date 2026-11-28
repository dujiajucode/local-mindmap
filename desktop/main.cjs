const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, session, shell } = require('electron')
const { randomUUID } = require('node:crypto')
const { access, mkdir, readFile, realpath, rename, rm, stat, writeFile } = require('node:fs/promises')
const { basename, dirname, extname, isAbsolute, join, relative, resolve } = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { startService } = require('./service.cjs')
const { createHistory } = require('./history.cjs')
const { productName, version, license, author } = require('../package.json')
const { configureAppProfile, previousProductName } = require('./app-profile.cjs')

configureAppProfile(app)
app.setName(productName)
const resources = app.isPackaged ? join(process.resourcesPath, 'local-mindmap') : join(__dirname, '..')
const runtime = app.isPackaged ? join(process.resourcesPath, 'runtime', 'bin', 'node') : process.env.LOCAL_MINDMAP_NODE
const workbenchFile = join(__dirname, 'workbench.html')
const workbenchURL = pathToFileURL(workbenchFile).href
const aboutFile = join(__dirname, 'about.html')
const aboutURL = pathToFileURL(aboutFile).href
const appIcon = join(__dirname, '..', 'public', 'sizhi-icon.png')
const setDocumentIcon = loadDocumentIcon()
const formats = new Map([
  ['png', 'PNG'], ['pdf', 'PDF（图像版）'], ['html', '交互式 HTML'], ['smm', '可编辑思维导图（SMM）'], ['md', 'Markdown']
])
const byWindow = new Map()
const byDocument = new Map()
const waitingFiles = []
const recentFile = join(app.getPath('userData'), 'recent-files.json')
const preferencesFile = join(app.getPath('userData'), 'preferences.json')
const history = createHistory({
  directory: join(app.getPath('userData'), 'document-history'),
  readDocument: async (...args) => (await importResources('lib/documents.mjs')).readDocument(...args),
  writeDocument: async (...args) => (await importResources('lib/documents.mjs')).writeDocument(...args)
})
const appearances = new Set(['system', 'light', 'dark'])
const canceled = { ok: false, canceled: true }
let recentWrites = Promise.resolve()
let preferenceWrites = Promise.resolve()
let recents = []
let preferences = { appearance: 'system', autoSave: false }
let firstNodeTipSeen = false
let workbench
let aboutWindow
let softwareLicenses
let service
let origin
let opening = Promise.resolve()
let fileOperations = Promise.resolve()
let launchComplete = false
let quitting = false
let finalQuit = false

function fail(code, message) {
  return Object.assign(new Error(message), { code })
}

function messageOf(error) {
  const messages = {
    DISK_CONFLICT: '原文件已发生变化。可以将当前导图另存为新文件。',
    ENOENT: '文件或文件夹已移动，或已被删除。',
    NOT_FOUND: '文件或文件夹已移动，或已被删除。',
    EACCES: '没有权限写入所选位置。请检查文件权限，或另存到其他位置。',
    EPERM: '系统拒绝了此操作。请检查文件权限，或选择其他位置。',
    EROFS: '所选位置为只读。请另选保存位置。',
    ENOSPC: '所选磁盘空间不足。请另选保存位置。'
  }
  return (typeof error?.code === 'string' && Object.hasOwn(messages, error.code) && messages[error.code]) ||
    error?.message || '操作未完成，请重试。'
}

function failed(error) {
  return { ok: false, code: error.code ?? 'FAILED', message: messageOf(error) }
}

function nativeDialog(method, window, options) {
  return window && !window.isDestroyed() ? dialog[method](window, options) : dialog[method](options)
}

function showError(window, title, error) {
  return nativeDialog('showMessageBox', window, {
    type: 'error', title, message: title, detail: messageOf(error), buttons: ['好']
  })
}

function focus(window) {
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

async function writeJSON(path, value) {
  const temporary = `${path}.${randomUUID()}`
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

async function describeRecents(items = recents) {
  return Promise.all(items.map(async item => {
    const info = await stat(item.path).catch(() => null)
    return { ...item, modifiedAt: info?.isFile() ? info.mtime.toISOString() : null, size: info?.isFile() ? info.size : null }
  }))
}

function publishRecents(items) {
  if (workbench && !workbench.isDestroyed()) {
    void describeRecents(items).then(result => {
      if (recents === items && workbench && !workbench.isDestroyed()) {
        workbench.webContents.send('mindmap:recents', result)
      }
    })
  }
}

function updateRecents(change) {
  const write = recentWrites.then(async () => {
    const items = change(recents)
    await writeJSON(recentFile, items)
    recents = items
    publishRecents(items)
  })
  recentWrites = write.catch(error => console.error('无法更新最近文件。', error.message))
  return write.catch(() => {
    throw fail('RECENTS_WRITE_FAILED', '无法保存最近记录。请稍后重试。')
  })
}

function remember(path, label) {
  if (!path) return
  const first = { path, name: label, openedAt: new Date().toISOString() }
  void updateRecents(items => [first, ...items.filter(item => item.path !== path)].slice(0, 20)).catch(() => {})
}

async function loadRecents() {
  try {
    const items = JSON.parse(await readFile(recentFile, 'utf8'))
    if (Array.isArray(items)) recents = items.filter(item => item && typeof item.path === 'string' &&
      isAbsolute(item.path) && typeof item.name === 'string' && typeof item.openedAt === 'string').slice(0, 20)
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('无法读取最近文件。', error.message)
  }
}

async function loadPreferences() {
  try {
    const stored = JSON.parse(await readFile(preferencesFile, 'utf8'))
    if (appearances.has(stored?.appearance)) preferences.appearance = stored.appearance
    if (typeof stored?.autoSave === 'boolean') preferences.autoSave = stored.autoSave
    firstNodeTipSeen = stored?.firstNodeTipSeen === true
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('无法读取偏好设置。', error.message)
  }
  nativeTheme.themeSource = preferences.appearance
}

function queuePreferenceWrite(write) {
  const change = preferenceWrites.then(write)
  preferenceWrites = change.catch(() => {})
  return change
}

function writePreferences(next) {
  return writeJSON(preferencesFile, firstNodeTipSeen ? { ...next, firstNodeTipSeen } : next)
}

function setPreferences(args) {
  if (!appearances.has(args?.appearance) || (args.autoSave !== undefined && typeof args.autoSave !== 'boolean')) {
    throw fail('INVALID_PREFERENCE', '请选择可用的外观和保存方式。')
  }
  return queuePreferenceWrite(async () => {
    const next = { appearance: args.appearance, autoSave: args.autoSave ?? preferences.autoSave }
    await writePreferences(next)
    preferences = next
    nativeTheme.themeSource = next.appearance
    if (workbench && !workbench.isDestroyed()) workbench.webContents.send('mindmap:preferences', next)
    for (const record of byDocument.values()) scheduleAutosave(record)
    return { ok: true, preferences: next }
  })
}

function dismissFirstNodeTip() {
  if (firstNodeTipSeen) return
  firstNodeTipSeen = true
  void queuePreferenceWrite(() => writePreferences(preferences)).catch(error => {
    console.error('无法保存首用提示状态。', error.message)
  })
  for (const { window } of byDocument.values()) {
    if (!window.isDestroyed()) window.webContents.send('mindmap:first-node-tip-seen')
  }
}

function createWindow(preload, geometry, allowedNavigation = () => false) {
  const window = new BrowserWindow({
    title: productName,
    ...(process.platform !== 'darwin' && { icon: appIcon }),
    ...geometry,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#15171e' : '#f5f6fa',
    webPreferences: {
      preload: join(__dirname, preload),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  const contents = window.webContents
  const restrictNavigation = event => {
    if (!event.isMainFrame || !allowedNavigation(event.url)) event.preventDefault()
  }
  contents.on('will-frame-navigate', restrictNavigation)
  contents.on('will-redirect', restrictNavigation)
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return window
}

function showWorkbench() {
  if (quitting) return
  if (workbench && !workbench.isDestroyed()) {
    focus(workbench)
    return
  }
  const window = createWindow('workbench-preload.cjs', { width: 860, height: 690, minWidth: 640, minHeight: 460 })
  workbench = window
  window.webContents.on('page-title-updated', event => event.preventDefault())
  window.once('closed', () => { workbench = undefined })
  window.once('ready-to-show', () => { if (!quitting) focus(window) })
  void window.loadFile(workbenchFile).catch(error => {
    if (!window.isDestroyed()) {
      window.destroy()
      void showError(undefined, '无法打开首页', error)
    }
  })
}

function showAbout() {
  if (quitting) return
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    if (aboutWindow.isVisible()) focus(aboutWindow)
    return
  }
  const title = `关于${productName}`
  const window = createWindow('about-preload.cjs', {
    title, width: 542, height: 474, minWidth: 442, minHeight: 398,
    minimizable: false, maximizable: false, fullscreenable: false
  })
  aboutWindow = window
  window.on('page-title-updated', event => event.preventDefault())
  window.once('closed', () => { aboutWindow = undefined })
  window.once('ready-to-show', () => { if (!quitting) focus(window) })
  void window.loadFile(aboutFile).catch(error => {
    if (!window.isDestroyed()) {
      window.destroy()
      void showError(undefined, '无法打开关于窗口', error)
    }
  })
}

async function getSoftwareLicenses() {
  if (!softwareLicenses) {
    softwareLicenses = importResources('lib/software-licenses.cjs').then(({ loadSoftwareLicenses }) =>
      loadSoftwareLicenses({
        projectRoot: resources,
        electronRoot: app.isPackaged ? join(process.resourcesPath, 'third-party-licenses') :
          join(resources, 'node_modules', 'electron', 'dist'),
        electronVersion: process.versions.electron,
        chromiumVersion: process.versions.chrome,
        runtimeExecutable: runtime
      })).catch(error => {
      softwareLicenses = undefined
      throw error
    })
  }
  return softwareLicenses
}

function loadDocumentIcon() {
  if (process.platform !== 'darwin') return
  const modulePath = app.isPackaged ? join(process.resourcesPath, 'document-icon.node') :
    join(resources, 'build', 'desktop-native', 'document-icon.node')
  const iconPath = Buffer.from(app.isPackaged ? join(process.resourcesPath, 'sizhi-smm-file.icns') :
    join(resources, 'design', 'sizhi-smm-file.icns'))
  try {
    const applyIcon = require(modulePath)
    return window => applyIcon(window.getNativeWindowHandle(), iconPath)
  } catch (error) {
    console.error('无法加载标题栏文件图标。', error.message)
  }
}

function updateDocument(record, details) {
  record.path = details.path
  record.name = details.name
  record.window.setTitle(`${record.name} · ${productName}`)
  record.window.setRepresentedFilename(record.path ?? '')
  if (record.path) setDocumentIcon?.(record.window)
}

function updateEditorState(record, state) {
  if (!state || typeof state.ready !== 'boolean' || typeof state.dirty !== 'boolean') return
  const newlyReady = !record.state?.ready && state.ready
  record.state = state
  record.window.setDocumentEdited(state.dirty)
  if (newlyReady) remember(record.path, record.name)
  scheduleAutosave(record)
  updateMenu()
}

function canAutosave(record) {
  const { state } = record
  return preferences.autoSave && !quitting && !record.crashed && !record.task && !record.closeTask &&
    !record.autoSavePaused && record.path && state?.ready && state.connected && state.wrapped &&
    state.dirty && state.canAutoSave && !state.saveError
}

function scheduleAutosave(record) {
  clearTimeout(record.autoSaveTimer)
  if (!canAutosave(record)) return
  record.autoSaveTimer = setTimeout(() => {
    if (canAutosave(record)) void performEditorAction(record, 'auto-save')
  }, 1600)
}

function rejectPending(record, error) {
  for (const response of record.pending.values()) {
    clearTimeout(response.timer)
    response.reject(error)
  }
  record.pending.clear()
}

function editorCommand(record, command, args) {
  if (record.window.isDestroyed() || record.crashed || !editorLocation(record.window.webContents.getURL(), record.editorURL)) {
    return Promise.reject(fail('EDITOR_UNAVAILABLE', '当前画布暂不可用。'))
  }
  const id = randomUUID()
  const response = Promise.withResolvers()
  if (command !== 'save') {
    response.timer = setTimeout(() => {
      record.pending.delete(id)
      response.reject(fail('EDITOR_TIMEOUT', '等待画布响应超时。'))
    }, command === 'export' ? 90_000 : 12_000)
  }
  record.pending.set(id, response)
  record.window.webContents.send('mindmap:editor-request', { id, command, args })
  return response.promise
}

function editorLocation(url, expected) {
  return url === expected || url === `${expected}#/`
}

async function showDocument(details) {
  const existing = byDocument.get(details.id)
  if (existing) {
    if (existing.state?.ready) remember(existing.path, existing.name)
    focus(existing.window)
    return
  }
  const editorURL = `${origin}/document?id=${details.id}`
  let connectedPage = false
  const window = createWindow('editor-preload.cjs', { width: 1190, height: 800, minWidth: 720, minHeight: 470 },
    url => !connectedPage && editorLocation(url, editorURL))
  const record = { id: details.id, window, editorURL, pending: new Map(), outputs: new Set() }
  const windowId = window.id
  byWindow.set(windowId, record)
  byDocument.set(details.id, record)
  updateDocument(record, details)
  window.webContents.on('did-navigate', (_event, url) => { if (editorLocation(url, editorURL)) connectedPage = true })
  window.webContents.on('page-title-updated', event => event.preventDefault())
  window.on('leave-html-full-screen', () => {
    void editorCommand(record, 'leave-presentation').catch(() => {})
  })
  if (setDocumentIcon) {
    window.on('leave-full-screen', () => {
      if (record.path) setDocumentIcon(window)
    })
  }
  window.webContents.on('render-process-gone', () => {
    record.crashed = true
    rejectPending(record, fail('EDITOR_UNAVAILABLE', '画布进程已停止，请关闭此窗口后重新打开文件。'))
    updateMenu()
  })
  window.webContents.on('did-fail-load', (_event, code, _description, url, mainFrame) => {
    if (mainFrame && url === editorURL && code !== -3) {
      void showError(window, '无法加载导图', new Error('请关闭这个窗口，再从首页重新打开导图。'))
    }
  })
  window.once('ready-to-show', () => { if (!quitting) focus(window) })
  window.on('close', event => {
    if (record.allowClose) return
    event.preventDefault()
    if (!quitting) void closeEditor(record)
  })
  window.once('closed', () => {
    clearTimeout(record.autoSaveTimer)
    byWindow.delete(windowId)
    byDocument.delete(record.id)
    rejectPending(record, fail('EDITOR_UNAVAILABLE', '编辑窗口已关闭。'))
    updateMenu()
  })
  try {
    await window.loadURL(details.url)
  } catch (error) {
    if (window.isDestroyed()) return
    record.allowClose = true
    window.destroy()
    await service.request('close', { id: record.id }).catch(() => {})
    throw error
  }
}

function enqueueOpen(parent, requests, showFailures = false) {
  const task = opening.then(async () => {
    let result = { ok: true }
    for (const { action, args } of requests) {
      if (quitting) return canceled
      try {
        await withFileAccess(async () => {
          const details = await service.request(action, args)
          await showDocument(details)
        })
      } catch (error) {
        result = failed(error)
        if (showFailures) await showError(parent, action === 'new' ? '无法新建导图' : '无法打开导图', error)
      }
    }
    return result
  })
  opening = task.catch(() => {})
  return task
}

function openPaths(parent, paths, showFailures) {
  return enqueueOpen(parent, paths.map(path => ({ action: 'open', args: { path } })), showFailures)
}

function withFileAccess(operation) {
  const task = fileOperations.then(operation)
  fileOperations = task.catch(() => {})
  return task
}

function acceptFiles(paths) {
  if (!launchComplete) waitingFiles.push(...paths)
  else void openPaths(undefined, paths, true)
}

function argumentPaths(argv, cwd) {
  return argv.filter(arg => !arg.startsWith('-') && extname(arg).toLowerCase() === '.smm')
    .map(arg => resolve(cwd, arg))
}

async function selectOpen(window, showFailures = false) {
  if (quitting) return canceled
  const result = await nativeDialog('showOpenDialog', window, {
    title: '打开导图', buttonLabel: '打开', filters: [{ name: '思维导图', extensions: ['smm'] }],
    properties: ['openFile', 'multiSelections', 'dontAddToRecent']
  })
  if (result.canceled) return canceled
  return openPaths(window, result.filePaths, showFailures)
}

async function selectImport(window, replace = false) {
  const result = await nativeDialog('showOpenDialog', window, {
    title: replace ? '选择要导入当前导图的文件' : '导入 Markdown', buttonLabel: '导入',
    filters: [{ name: replace ? '思维导图和 Markdown' : 'Markdown',
      extensions: replace ? ['smm', 'md', 'markdown'] : ['md', 'markdown'] }],
    properties: ['openFile', 'dontAddToRecent']
  })
  if (!result.canceled) return result.filePaths[0]
}

async function localAttachment(path) {
  const actual = await realpath(path)
  const info = await stat(actual, { bigint: true })
  if (!info.isFile() && !info.isDirectory()) throw fail('INVALID_ATTACHMENT', '请选择普通文件或文件夹。')
  return { path: actual, info }
}

async function chooseAttachment(record, kind) {
  if (kind !== 'file' && kind !== 'folder') throw fail('INVALID_ATTACHMENT', '请选择文件或文件夹。')
  const folder = kind === 'folder'
  const result = await nativeDialog('showOpenDialog', record.window, {
    title: folder ? '选择附件文件夹' : '选择附件文件', buttonLabel: '选取',
    defaultPath: record.path ? dirname(record.path) : app.getPath('documents'),
    properties: [folder ? 'openDirectory' : 'openFile', 'dontAddToRecent']
  })
  if (result.canceled || !result.filePaths[0]) return canceled
  const { path, info } = await localAttachment(result.filePaths[0])
  if (folder !== info.isDirectory()) throw fail('INVALID_ATTACHMENT', folder ? '请选择文件夹。' : '请选择普通文件。')
  const { attachmentReference, isRelativeAttachment } = await importResources('public/document-data.js')
  if (!attachmentReference(path)) throw fail('INVALID_ATTACHMENT', '此附件路径含有无法保存的字符或过长。')
  let relativePath = record.path ? relative(dirname(record.path), path) || '.' : undefined
  if (relativePath && !isRelativeAttachment(relativePath)) relativePath = `./${relativePath}`
  return { ok: true, path, relativePath: attachmentReference(relativePath) || undefined, name: basename(path) || path }
}

async function openAttachment(record, input) {
  const { attachmentReference, isRelativeAttachment, safeLink } = await importResources('public/document-data.js')
  const reference = attachmentReference(input)
  const url = safeLink(reference, false)
  if (url) {
    await shell.openExternal(url)
    return { ok: true }
  }

  let path
  if (isAbsolute(reference)) path = reference
  else if (/^file:\/\//i.test(reference.trimStart())) {
    try { path = fileURLToPath(reference) } catch {}
  } else if (isRelativeAttachment(reference)) {
    if (!record.path) throw fail('UNSAVED_ATTACHMENT', '请先保存导图，或为此附件重新选择位置。')
    path = resolve(dirname(record.path), reference)
  }
  if (!path) throw fail('INVALID_ATTACHMENT', '无法打开此设备上的附件路径。请重新选择文件或文件夹。')

  const attachment = await localAttachment(path)
  const { response } = await nativeDialog('showMessageBox', record.window, {
    type: 'question', message: attachment.info.isDirectory() ? '打开本地文件夹？' : '打开本地文件？',
    detail: `将打开以下位置。\n${attachment.path}`,
    buttons: ['打开', '取消'], defaultId: 1, cancelId: 1, noLink: true
  })
  if (response !== 0 || record.window.isDestroyed() || quitting) return canceled
  const current = await localAttachment(path)
  if (current.path !== attachment.path || current.info.dev !== attachment.info.dev || current.info.ino !== attachment.info.ino) {
    throw fail('ATTACHMENT_CHANGED', '附件位置已变化，请重新打开并确认路径。')
  }
  if (await shell.openPath(current.path)) throw fail('OPEN_ATTACHMENT_FAILED', '系统无法打开这个附件。')
  return { ok: true }
}

async function selectTarget(record, {
  title, buttonLabel, extension, label, suffix = '', stem = record.name.replace(/\.smm$/i, '')
}) {
  const directory = record.path ? dirname(record.path) : app.getPath('documents')
  const result = await nativeDialog('showSaveDialog', record.window, {
    title, message: title, buttonLabel, showsTagField: false,
    defaultPath: join(directory, `${stem}${suffix}.${extension}`),
    filters: [{ name: label, extensions: [extension] }],
    properties: ['createDirectory', 'dontAddToRecent']
  })
  if (result.canceled || !result.filePath) return
  return extname(result.filePath) ? result.filePath : `${result.filePath}.${extension}`
}

async function confirmOverwrite(record, path) {
  const { response } = await nativeDialog('showMessageBox', record.window, {
    type: 'warning', message: `替换“${basename(path)}”？`,
    detail: '所选位置已有文件。确认后将把当前内容写入该位置。',
    buttons: ['替换', '取消'], defaultId: 1, cancelId: 1, noLink: true
  })
  return response === 0
}

async function confirmConversion(record, state) {
  if (state.wrapped || !state.modifiedFormat) return true
  const { response } = await nativeDialog('showMessageBox', record.window, {
    type: 'question', message: '转换为完整导图格式？',
    detail: '完整格式可保留当前布局和主题。保存前会在「历史版本」中备份当前磁盘文件。',
    buttons: ['备份并转换', '取消'], defaultId: 0, cancelId: 1, noLink: true
  })
  return response === 0
}

async function saveDocument(record, mode, state) {
  if (!state.ready) throw fail('EDITOR_UNAVAILABLE', '请等待导图打开。')
  if (state.busy) throw fail('EDITOR_BUSY', '请先完成当前输入或拖动，再保存。')
  if (!state.connected) throw fail('DISCONNECTED', '与本机服务的连接已断开，请使用「保存副本」。')
  const converting = !state.wrapped && state.modifiedFormat
  if (mode === 'auto-save' && (!state.canAutoSave || !state.wrapped || !state.dirty || state.saveError)) return false
  if (converting && record.path && !await confirmConversion(record, state)) return false
  const { rootFilenameStem } = await importResources('public/document-data.js')
  const choosePath = mode === 'save-as' || !record.path
  const path = choosePath && await selectTarget(record, {
    title: record.path ? '导图另存为' : '保存导图', buttonLabel: '保存',
    extension: 'smm', label: '思维导图', stem: rootFilenameStem(state.rootTitle)
  })
  if (choosePath && !path) return false
  return withFileAccess(async () => {
    const { grant, exists, targetPath } = await service.request('prepare-save', { id: record.id, path: path || undefined })
    try {
      if (exists && !await confirmOverwrite(record, path)) return false
      if (converting && record.path) {
        const { readDocument } = await importResources('lib/documents.mjs')
        const { prepareAttachmentRebase } = await importResources('public/document-data.js')
        const previous = await readDocument(record.path)
        prepareAttachmentRebase(previous.wrapped ? previous.value.root : previous.value, dirname(record.path))?.()
        await history.create(record.path, JSON.stringify(previous.value), '格式转换前备份')
      }
      const result = await editorCommand(record, 'save', {
        grant, convert: state.modifiedFormat, fromDirectory: record.path ? dirname(record.path) : undefined,
        toDirectory: dirname(targetPath)
      })
      updateDocument(record, result)
      updateEditorState(record, result)
      if (mode === 'auto-save') publishRecents(recents)
      else remember(record.path, record.name)
      record.autoSavePaused = false
      return { ok: true, path: record.path, name: record.name }
    } finally {
      await service.request('cancel-save', { id: record.id, grant }).catch(() => {})
    }
  })
}

async function importResources(file) {
  return import(pathToFileURL(join(resources, file)).href)
}

async function checkCopyTarget(target) {
  const paths = [...byDocument.values()].map(record => record.path).filter(Boolean)
  if (paths.includes(target.path)) throw fail('DESTINATION_OPEN', '这份文件已打开。请为副本选择新名称。')
  if (target.identity) {
    const identities = await Promise.all(paths.map(path => stat(path, { bigint: true }).catch(() => null)))
    if (identities.some(info => info && `${info.dev}:${info.ino}` === target.identity)) {
      throw fail('DESTINATION_OPEN', '这份文件已打开。请为副本选择新名称。')
    }
  }
}

async function writeOutput(record, format, state, preview) {
  const isCopy = format === 'smm'
  if (isCopy && (!state.ready || state.busy)) throw fail('EDITOR_BUSY', '请完成当前编辑后再保存副本。')
  const pdfLayout = preview?.pdfLayout
  const previewed = preview?.previewed === true
  if (pdfLayout !== undefined && (format !== 'pdf' || !['single', 'a4'].includes(pdfLayout))) {
    throw fail('INVALID_PDF_LAYOUT', '请选择支持的 PDF 页面格式。')
  }
  if (pdfLayout === 'a4' && !previewed) throw fail('EXPORT_CHANGED', '请先生成 PDF 预览。')
  const label = isCopy ? '思维导图' : formats.get(format)
  const { rootFilenameStem } = await importResources('public/document-data.js')
  const path = await selectTarget(record, {
    title: isCopy ? '保存导图副本' : `导出 ${label}`,
    buttonLabel: isCopy ? '保存' : '导出',
    label, extension: format, suffix: isCopy ? ' - 副本' : '',
    stem: !record.path ? rootFilenameStem(state?.rootTitle ?? preview?.stem) : undefined
  })
  if (!path) return false
  return withFileAccess(async () => {
    const { maximumArtifactBytes, saveDestination, saveFingerprint, writeArtifact, writeDocument } =
      await importResources('lib/documents.mjs')
    const target = await saveDestination(path, `.${format}`)
    if (isCopy) await checkCopyTarget(target)
    const options = isCopy ? {} : { maximumBytes: maximumArtifactBytes }
    const fingerprint = target.exists ? await saveFingerprint(target.path, target.identity, options) : null
    if (target.exists && !await confirmOverwrite(record, path)) return false
    const expected = { expectedIdentity: target.identity, expectedDirectory: target.directory }
    if (isCopy) {
      const { source } = await editorCommand(record, 'copy', {
        previewed, fromDirectory: record.path ? dirname(record.path) : undefined, toDirectory: dirname(target.path)
      })
      await writeDocument(target.path, source, fingerprint, expected)
    } else {
      const { html, base64 } = await editorCommand(record, 'export', { format, previewed, pdfLayout })
      if (format === 'html') {
        if (typeof html !== 'string' || !html) throw fail('EXPORT_FAILED', '无法生成 HTML 文件。')
        await writeArtifact(target.path, html, fingerprint, expected)
      } else {
        if (typeof base64 !== 'string' || base64.length > Math.ceil(maximumArtifactBytes / 3) * 4) {
          throw fail('EXPORT_FAILED', '导出文件过大或未能生成。')
        }
        let bytes = Buffer.from(base64, 'base64')
        if (pdfLayout === 'a4') {
          const { createPaginatedPdf } = await importResources('lib/paginated-pdf.mjs')
          bytes = await createPaginatedPdf(bytes)
        }
        await writeArtifact(target.path, bytes, fingerprint, expected)
      }
    }
    record.outputs.add(target.path)
    return { ok: true, path: target.path, name: basename(target.path) }
  })
}

async function revealFile(path) {
  if (!(await stat(path)).isFile()) throw fail('NOT_FOUND', '该文件已移动或删除。')
  shell.showItemInFolder(path)
  return { ok: true }
}

async function replaceWithBackup(record, source, label) {
  const backup = await editorCommand(record, 'copy', { fromDirectory: dirname(record.path) })
  await history.create(record.path, backup.source, label)
  await editorCommand(record, 'replace', source)
  record.autoSavePaused = true
  return { ok: true }
}

async function replaceFromImport(record, state) {
  if (!state.ready || !state.connected || !record.path || state.readOnly || state.busy) {
    throw fail('EDITOR_BUSY', '请保存并完成当前编辑，然后再导入。')
  }
  const path = await selectImport(record.window, true)
  if (!path) return canceled
  return withFileAccess(async () => {
    const source = await service.request('read-import', { path })
    const { response } = await nativeDialog('showMessageBox', record.window, {
      type: 'warning', message: `将“${basename(path)}”导入当前导图？`,
      detail: '当前画布会先备份到「历史版本」。导入内容会替换画布，保存后写入当前文件。',
      buttons: ['备份并导入', '取消'], defaultId: 1, cancelId: 1, noLink: true
    })
    if (response !== 0) return canceled
    return replaceWithBackup(record, source, '导入前备份')
  })
}

async function restoreHistoryVersion(record, state, id) {
  if (!record.path) throw fail('HISTORY_INVALID_DOCUMENT', '请先保存导图，再恢复历史版本。')
  if (state.readOnly) throw fail('EDITOR_READ_ONLY', '请退出只读模式，再恢复历史版本。')
  if (!state.ready || !state.connected || state.busy) {
    throw fail('EDITOR_BUSY', '请先连接并完成当前编辑，再恢复历史版本。')
  }
  const { response } = await nativeDialog('showMessageBox', record.window, {
    type: 'warning', message: '将此历史版本恢复到当前导图？',
    detail: '当前画布及未保存的修改会先备份到「历史版本」。请检查恢复后的导图，再手动保存。',
    buttons: ['备份并恢复', '取消'], defaultId: 1, cancelId: 1, noLink: true
  })
  if (response !== 0 || quitting || record.closeTask || record.window.isDestroyed()) return canceled
  return withFileAccess(async () => {
    const source = await history.read(record.path, id)
    return replaceWithBackup(record, source, '恢复前备份')
  })
}

async function unlock(record) {
  if (!record.window.isDestroyed() && !record.crashed && record.state?.ready) {
    await editorCommand(record, 'cancel-close').catch(() => {})
  }
}

function performEditorAction(record, action, args, fromMenu = false) {
  if (quitting || record.closeTask || record.task) return canceled
  const saving = ['save', 'save-as', 'auto-save'].includes(action)
  const artifact = action === 'export' && args.format !== 'smm'
  const needsLock = !artifact && !['history-list', 'history-open'].includes(action)
  const run = async () => {
    try {
      if (artifact) return await writeOutput(record, args.format, undefined, args) || canceled
      if (action === 'history-list') return { ok: true, entries: await history.list(record.path) }
      if (action === 'history-open') {
        const path = await history.snapshot(record.path, args?.id)
        return enqueueOpen(record.window, [{ action: 'open-copy', args: { path } }])
      }
      const state = await editorCommand(record, 'prepare-close', { automatic: action === 'auto-save' })
      if (action === 'import-replace') return await replaceFromImport(record, state)
      if (action === 'history-restore') return await restoreHistoryVersion(record, state, args?.id)
      if (action === 'history-create') {
        const { source } = await editorCommand(record, 'copy', { fromDirectory: dirname(record.path) })
        const entry = await history.create(record.path, source, args?.label)
        return { ok: true, entry }
      }
      if (action === 'save-copy' || action === 'export') {
        return await writeOutput(record, 'smm', state, action === 'export' ? args : undefined) || canceled
      }
      return await saveDocument(record, action, state) || canceled
    } catch (error) {
      if (action === 'auto-save') record.autoSavePaused = true
      return failed(error)
    } finally {
      if (needsLock) await unlock(record)
    }
  }
  record.task = run().then(result => {
    if (!record.window.isDestroyed() && (saving || fromMenu)) {
      record.window.webContents.send('mindmap:file-result', { action, ...result })
    }
    return result
  }).finally(() => {
    record.task = null
    scheduleAutosave(record)
  })
  return record.task
}

async function confirmClose(record) {
  if (record.task) await record.task
  if (record.window.isDestroyed() || !record.state?.ready) return true
  if (record.crashed) {
    if (!record.state.dirty) return true
    const { response } = await nativeDialog('showMessageBox', record.window, {
      type: 'warning', message: '关闭已停止的画布？', detail: '画布进程已停止，未保存的修改可能无法恢复。',
      buttons: ['关闭', '取消'], defaultId: 1, cancelId: 1, noLink: true
    })
    return response === 0
  }
  const state = await editorCommand(record, 'prepare-close')
  if (state.busy) throw fail('EDITOR_BUSY', '请先完成当前输入或拖动，再关闭窗口。')
  if (!state.dirty) return true
  const { response } = await nativeDialog('showMessageBox', record.window, {
    type: 'question', message: `保存「${record.name}」的修改？`,
    detail: '选择「不保存」会丢弃本次修改。',
    buttons: [state.connected ? '保存' : '保存副本…', '不保存', '取消'],
    defaultId: 0, cancelId: 2, noLink: true
  })
  if (response === 0) {
    return state.connected ? saveDocument(record, 'save', state) : writeOutput(record, 'smm', state)
  }
  return response === 1
}

async function closeConfirmed(record) {
  if (service.connected) await service.request('close', { id: record.id })
  record.allowClose = true
  if (!record.window.isDestroyed()) record.window.close()
}

function closeEditor(record) {
  if (record.closeTask) return record.closeTask
  const close = async () => {
    try {
      if (await confirmClose(record)) await closeConfirmed(record)
    } catch (error) {
      await showError(record.window, '关闭未完成', error)
    } finally {
      if (!record.allowClose) await unlock(record)
    }
  }
  record.closeTask = close().finally(() => {
    record.closeTask = null
    if (!record.allowClose) scheduleAutosave(record)
  })
  return record.closeTask
}

async function quit() {
  if (quitting) return
  quitting = true
  const locked = []
  let active
  try {
    await opening
    const records = [...byDocument.values()]
    await Promise.all(records.map(record => record.closeTask))
    const focused = BrowserWindow.getFocusedWindow()
    records.sort((left, right) => Number(right.window === focused) - Number(left.window === focused))
    for (const record of records) {
      if (record.window.isDestroyed()) continue
      active = record
      locked.push(record)
      if (!await confirmClose(record)) return
    }
    active = null
    await recentWrites
    try {
      await service?.stop()
    } catch (error) {
      await showError(undefined, '本机服务退出异常', error)
    }
    let pendingPreferences
    do {
      pendingPreferences = preferenceWrites
      await pendingPreferences
    } while (pendingPreferences !== preferenceWrites)
    for (const record of locked) record.allowClose = true
    finalQuit = true
    app.quit()
  } catch (error) {
    await showError(active?.window, '退出未完成', error)
  } finally {
    if (!finalQuit) {
      await Promise.all(locked.map(unlock))
      quitting = false
      for (const record of byDocument.values()) scheduleAutosave(record)
    }
  }
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\"'\"'")}'`
}

async function connectCodex(window) {
  const locations = app.isPackaged ? [process.resourcesPath] :
    [productName, previousProductName].map(label => `/Applications/${label}.app/Contents/Resources`)
  const installations = await Promise.all(locations.map(async path => {
    const command = join(path, 'runtime', 'bin', 'node')
    const entry = join(path, 'local-mindmap', 'mcp.mjs')
    return Promise.all([access(command), access(entry)]).then(() => ({ command, entry }), () => null)
  }))
  const installed = installations.find(Boolean)
  if (!installed) throw fail('APP_NOT_INSTALLED', `请先将「${productName}」拖入「应用程序」，再连接 Codex。`)
  const { command, entry } = installed
  const server = 'local_mindmap_desktop'
  const stateDirectory = process.env.MINDMAP_STATE_DIR && resolve(resources, process.env.MINDMAP_STATE_DIR)
  const cliEnvironment = stateDirectory ? ` --env ${shellQuote(`MINDMAP_STATE_DIR=${stateDirectory}`)}` : ''
  const tomlEnvironment = stateDirectory
    ? `\n[mcp_servers.${server}.env]\nMINDMAP_STATE_DIR = ${JSON.stringify(stateDirectory)}\n` : ''
  const cli = `codex mcp add ${server}${cliEnvironment} -- ${shellQuote(command)} ${shellQuote(entry)} --desktop`
  const toml = `[mcp_servers.${server}]\ncommand = ${JSON.stringify(command)}\nargs = [${JSON.stringify(entry)}, "--desktop"]\n${tomlEnvironment}`
  const { response } = await nativeDialog('showMessageBox', window, {
    type: 'info', message: '连接 Codex',
    detail: `连上之后，可以和 Codex 一起修改已打开的导图。请复制注册命令到终端运行，或将 TOML 配置加入 MCP 设置。修改会先出现在画布上，确认后再保存。\n\n服务器名称：${server}`,
    buttons: ['复制注册命令', '复制 TOML 配置', '取消'], defaultId: 0, cancelId: 2, noLink: true
  })
  if (response === 0) clipboard.writeText(cli)
  if (response === 1) clipboard.writeText(toml)
}

function ownsFrame(event, window) {
  return window && !window.isDestroyed() && event.sender === window.webContents &&
    event.senderFrame && event.senderFrame === window.webContents.mainFrame
}

function editorFrom(event) {
  const window = BrowserWindow.fromWebContents(event.sender)
  const record = window && byWindow.get(window.id)
  return record && ownsFrame(event, window) && editorLocation(event.senderFrame.url, record.editorURL) ? record : undefined
}

function allowsFullscreen(contents, permission, details) {
  if (permission !== 'fullscreen' || !contents || !details.isMainFrame) return false
  const window = BrowserWindow.fromWebContents(contents)
  const record = window && byWindow.get(window.id)
  return Boolean(record && !record.crashed && editorLocation(contents.getURL(), record.editorURL) &&
    (!details.requestingUrl || editorLocation(details.requestingUrl, record.editorURL)))
}

function installIPC() {
  ipcMain.handle('mindmap:about', async (event, action, reference) => {
    if (quitting || !ownsFrame(event, aboutWindow) || event.senderFrame.url !== aboutURL) return canceled
    try {
      if (action === 'info') {
        const { loadProjectLicense } = await importResources('lib/software-licenses.cjs')
        const [project, buildDate] = await Promise.all([
          loadProjectLicense(resources).catch(() => null),
          app.isPackaged ? readFile(join(resources, 'build-date'), 'utf8').catch(() => '') : ''
        ])
        return { ok: true, name: productName, version, license, copyright: project?.copyright || author, buildDate: buildDate.trim() }
      }
      if (action === 'project-license') {
        const { loadProjectLicense } = await importResources('lib/software-licenses.cjs')
        const project = await loadProjectLicense(resources)
        return { ok: true, text: project.text }
      }
      if (action === 'close') {
        aboutWindow.close()
        return { ok: true }
      }
      if (action === 'list') {
        const { groups } = await getSoftwareLicenses()
        return {
          ok: true,
          groups: groups.map(group => ({
            name: group.name,
            items: group.items.map(({ name, version, license, files, note }) => ({
              name, version, license, note, files: files.map(file => file.name)
            }))
          }))
        }
      }
      if (action === 'read' && Array.isArray(reference) && reference.length === 3 &&
          reference.every(index => Number.isSafeInteger(index) && index >= 0)) {
        const [groupIndex, itemIndex, fileIndex] = reference
        const { groups } = await getSoftwareLicenses()
        const file = groups[groupIndex]?.items[itemIndex]?.files[fileIndex]
        if (file) {
          const { readSoftwareLicense } = await importResources('lib/software-licenses.cjs')
          return { ok: true, text: await readSoftwareLicense(resources, file) }
        }
      }
      return failed(fail('NOT_FOUND', '找不到此许可证。'))
    } catch (error) {
      console.error('无法读取关于窗口的内容。', error.message)
      return failed(fail('ABOUT_UNAVAILABLE', '无法读取许可证，请重试。'))
    }
  })
  ipcMain.handle('mindmap:workbench-action', async (event, { action, args } = {}) => {
    const window = workbench
    if (quitting || !ownsFrame(event, window) || event.senderFrame.url !== workbenchURL) return canceled
    try {
      if (action === 'list') {
        await recentWrites
        return await describeRecents()
      }
      if (action === 'preferences') return { ok: true, preferences }
      if (action === 'about') {
        showAbout()
        return { ok: true }
      }
      if (action === 'set-preferences') return await setPreferences(args)
      if (action === 'new') return await enqueueOpen(window, [{ action: 'new', args: { template: args?.template } }])
      if (action === 'open') return await selectOpen(window)
      if (action === 'import') {
        const path = await selectImport(window)
        return path ? await enqueueOpen(window, [{ action: 'import', args: { path } }]) : canceled
      }
      if (action === 'connect') {
        await connectCodex(window)
        return { ok: true }
      }
      if (action === 'clear-recents') {
        await updateRecents(() => [])
        return { ok: true }
      }
      const recent = recents.find(item => item.path === args?.path)
      if (recent) {
        if (action === 'recent') return await openPaths(window, [recent.path])
        if (action === 'reveal-recent') return await revealFile(recent.path)
        if (action === 'remove-recent') {
          await updateRecents(items => items.filter(item => item.path !== recent.path))
          return { ok: true }
        }
      }
      return failed(fail('NOT_FOUND', '找不到此操作或文件。'))
    } catch (error) {
      return failed(error)
    }
  })
  ipcMain.handle('mindmap:editor-action', async (event, { action, args } = {}) => {
    const record = editorFrom(event)
    if (!record || record.crashed || finalQuit) return canceled
    try {
      if (action === 'first-node-tip') return { ok: true, seen: firstNodeTipSeen }
      if (action === 'dismiss-first-node-tip') {
        dismissFirstNodeTip()
        return { ok: true }
      }
      if (quitting || record.closeTask) return canceled
      if (action === 'workbench') return showWorkbench()
      if (action === 'about') {
        showAbout()
        return { ok: true }
      }
      if (action === 'close') return closeEditor(record)
      if (action === 'choose-attachment' || action === 'open-attachment') {
        if (!record.state?.ready || record.task) return canceled
        return action === 'choose-attachment'
          ? await chooseAttachment(record, args?.kind) : await openAttachment(record, args?.reference)
      }
      if (action === 'open-link') {
        const { safeLink } = await importResources('public/document-data.js')
        const url = safeLink(args?.url)
        if (url) await shell.openExternal(url)
        return
      }
      if (action === 'reveal-output') {
        if (record.outputs.has(args?.path)) return await revealFile(args.path)
        return failed(fail('NOT_FOUND', '找不到此次导出的文件。'))
      }
      if (['save', 'save-as', 'save-copy', 'import-replace', 'history-restore'].includes(action) ||
          (record.path && ['history-list', 'history-create', 'history-open'].includes(action)) ||
          (action === 'export' && formats.has(args?.format))) return await performEditorAction(record, action, args)
      return failed(fail('NOT_FOUND', '找不到此操作。'))
    } catch (error) {
      return failed(error)
    }
  })
  ipcMain.on('mindmap:editor-state', (event, state) => {
    const record = editorFrom(event)
    if (record) updateEditorState(record, state)
  })
  ipcMain.on('mindmap:editor-response', (event, reply) => {
    const record = editorFrom(event)
    const response = record?.pending.get(reply?.id)
    if (!response) return
    record.pending.delete(reply.id)
    clearTimeout(response.timer)
    if (reply.error) response.reject(fail(reply.error.code, reply.error.message))
    else response.resolve(reply.result)
  })
}

function selectedEditor(window) {
  return window && byWindow.get(window.id)
}

function updateMenu() {
  const menu = Menu.getApplicationMenu()
  if (!menu) return
  const record = selectedEditor(BrowserWindow.getFocusedWindow())
  const ready = Boolean(record?.state?.ready && !record.crashed)
  for (const id of ['copy-map', 'export-map', 'find']) menu.getMenuItemById(id).enabled = ready
  for (const id of ['undo', 'redo']) menu.getMenuItemById(id).enabled = ready && !record.state.readOnly
  for (const id of ['save', 'save-as']) menu.getMenuItemById(id).enabled = ready && record.state.connected
}

function installMenu() {
  const action = (command, args) => (_item, window) => {
    const record = selectedEditor(window)
    if (record) void performEditorAction(record, command, args, true)
  }
  const edit = (command, args) => (_item, window) => {
    const record = selectedEditor(window)
    if (record && !quitting && !record.closeTask && !record.task) {
      void editorCommand(record, command, args).catch(error => showError(window, '操作未完成', error))
    }
  }
  const exportItem = (format, label) => ({ label: `${label}…`, click: edit('open-export', { format }) })
  const exports = [...formats].filter(([format]) => format !== 'md').map(([format, label]) => exportItem(format, label))
  exports.push({ type: 'separator' }, { label: '更多格式', submenu: [exportItem('md', 'Markdown 大纲')] })
  const menu = Menu.buildFromTemplate([
    { label: productName, submenu: [
      { id: 'about-sizhi', label: `关于${productName}`, click: showAbout }, { type: 'separator' },
      { label: `隐藏${productName}`, role: 'hide' }, { label: '隐藏其他', role: 'hideOthers' },
      { label: '全部显示', role: 'unhide' }, { type: 'separator' }, { label: `退出${productName}`, role: 'quit' }
    ] },
    { label: '文件', submenu: [
      { label: '新建导图', accelerator: 'Command+N', click: (_item, window) => {
        void enqueueOpen(window, [{ action: 'new' }], true)
      } },
      { label: '打开导图…', accelerator: 'Command+O', click: (_item, window) => {
        void selectOpen(window, true).catch(error => showError(window, '无法打开导图', error))
      } },
      { label: '导入 Markdown…', click: (_item, window) => {
        void selectImport(window).then(path => path &&
          enqueueOpen(window, [{ action: 'import', args: { path } }], true))
          .catch(error => showError(window, '无法导入 Markdown', error))
      } },
      { label: '首页', accelerator: 'Command+Shift+O', click: showWorkbench },
      { type: 'separator' },
      { id: 'save', label: '保存', accelerator: 'Command+S', click: action('save') },
      { id: 'save-as', label: '另存为…', accelerator: 'Command+Shift+S', click: action('save-as') },
      { id: 'copy-map', label: '保存副本…', click: action('save-copy') },
      { id: 'export-map', label: '导出', submenu: exports },
      { type: 'separator' },
      { label: '关闭窗口', accelerator: 'Command+W', click: (_item, window) => window?.close() }
    ] },
    { label: '编辑', submenu: [
      { id: 'undo', label: '撤销', accelerator: 'Command+Z', registerAccelerator: false, click: edit('undo') },
      { id: 'redo', label: '重做', accelerator: 'Command+Shift+Z', registerAccelerator: false, click: edit('redo') },
      { type: 'separator' },
      { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' },
      { label: '全选', role: 'selectAll' }, { type: 'separator' },
      { id: 'find', label: '查找节点…', accelerator: 'Command+F', click: edit('focus-search') }
    ] },
    { label: '窗口', role: 'window', submenu: [
      { label: '最小化', role: 'minimize' }, { label: '缩放窗口', role: 'zoom' },
      { type: 'separator' }, { label: '全部置于顶层', role: 'front' }
    ] },
    { label: '帮助', role: 'help', submenu: [
      { label: '连接 Codex…', click: (_item, window) => {
        void connectCodex(window).catch(error => showError(window, '无法准备 Codex 配置', error))
      } }
    ] }
  ])
  Menu.setApplicationMenu(menu)
  updateMenu()
}

async function start() {
  if (!runtime) throw new Error('请运行 npm run desktop 启动开发版。')
  await Promise.all([loadRecents(), loadPreferences()])
  if (quitting) return
  if (!app.isPackaged) app.dock?.setIcon(appIcon)
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(allowsFullscreen(contents, permission, details))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
    return allowsFullscreen(contents, permission, details)
  })
  session.defaultSession.on('will-download', event => event.preventDefault())
  service = startService(runtime, join(resources, 'server.mjs'), () => {
    if (!quitting) updateMenu()
  })
  origin = await service.ready
  installIPC()
  installMenu()
  if (quitting) return
  launchComplete = true
  const initial = waitingFiles.splice(0)
  if (initial.length) await openPaths(undefined, initial, true)
  if (!byDocument.size) showWorkbench()
}

app.on('open-file', (event, path) => {
  event.preventDefault()
  acceptFiles([path])
})
if (!app.requestSingleInstanceLock()) app.exit()
else {
  waitingFiles.push(...argumentPaths(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd()))
  app.on('second-instance', (_event, argv, cwd) => {
    const paths = argumentPaths(argv, cwd)
    if (paths.length) acceptFiles(paths)
    else if (launchComplete && !quitting) {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      if (window) focus(window)
      else showWorkbench()
    }
  })
  app.on('activate', () => {
    if (launchComplete && !quitting && !BrowserWindow.getAllWindows().length) showWorkbench()
  })
  app.on('browser-window-focus', updateMenu)
  app.on('window-all-closed', () => {})
  app.on('before-quit', event => {
    if (finalQuit) return
    event.preventDefault()
    void quit()
  })
  void app.whenReady().then(start).catch(async error => {
    if (quitting) return
    const detail = error.code === 'SERVICE_IN_USE'
      ? new Error('已有思维导图服务在运行。请在旧会话保存并关闭导图，退出旧服务，再重新打开桌面应用。')
      : error
    await showError(undefined, `无法启动${productName}`, detail)
    await service?.stop().catch(() => {})
    finalQuit = true
    app.quit()
  })
}
