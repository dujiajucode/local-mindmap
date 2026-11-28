import { applyOperations, describeNodes, indexNodes } from './tree.js'
import { cleanDocument } from './editor-content.js'
import { createDesktopEditor } from './desktop-editor.js'
import { maximumDocumentBytes, prepareAttachmentRebase, safeLink } from './document-data.js'
import { readBitmap } from './editor-insert.js'
import { createHtmlExport } from './html-export.js'

const productName = document.title
const documentName = document.querySelector('#document-name')
const status = document.querySelector('#status')
const saveButton = document.querySelector('#save')
const desktop = window.mindmapDesktop
const exportButton = document.createElement('button')
exportButton.id = 'export'
exportButton.textContent = '导出'
exportButton.disabled = true
if (!desktop) documentName.before(exportButton)
const copyButton = document.querySelector('#copy')
const app = document.querySelector('#app')
const id = new URLSearchParams(location.search).get('id')
const session = sessionStorage.getItem('local-mindmap-session')
const ws = session ? new WebSocket(`ws://${location.host}/editor/${id}`, ['local-mindmap', session]) : null
if (!ws) status.textContent = desktop ? '无法打开导图。请返回首页后重试。' : '请从启动器打开导图，也可运行 npm run open。'
let map
let metadata
let ready = false
let revision = 0
let currentSignature
let savedSignature
let originalFormat
let currentFormat
let saving
let saveError = null
let saveNotice = null
let extraFields = {}
let replaced = false
let replacementWrapped = false
let reviewPending = false
let applying = false
let closing = false
let exporting = false
let preparedExport
let sourceEditor
let composing = false
let lastReported
let lastServiceDirty
const desktopUI = desktop && createDesktopEditor({
  documentName, status, saveButton, copyButton, action: desktopAction,
  previewExport: prepareExport,
  discardExport: () => { preparedExport = undefined },
  isComposing: () => composing,
  changed: () => { if (ready) sync() },
  titleOf: node => nodeTitle(node.data)
})

function send(value) {
  ws.send(JSON.stringify(value))
}

function error(code, message) {
  return Object.assign(new Error(message), { code })
}

function signature(data) {
  return JSON.stringify([data.root, data.layout, data.theme])
}

function formatSignature(data) {
  return JSON.stringify([data.layout, data.theme])
}

function connected() {
  return ws?.readyState === WebSocket.OPEN
}

function localEditBusy() {
  return composing || desktopUI?.isPresenting?.() || desktopUI?.isChangingFormat?.() || map?.drag?.isDragging ||
    sourceEditor?.state.isOutlineEdit || sourceEditor?.state.isSourceCodeEdit
}

function editorState() {
  const editing = Boolean(map?.renderer.textEdit.isShowTextEdit())
  const pending = Boolean(desktopUI?.hasPendingEdits())
  const locked = Boolean(localEditBusy() || applying || exporting)
  const dirty = Boolean(replaced || currentSignature !== savedSignature || pending || (ready && editing))
  return {
    ready,
    dirty,
    reviewPending: dirty && reviewPending,
    saving: Boolean(saving),
    busy: locked,
    composing,
    wrapped: Boolean(metadata?.wrapped),
    modifiedFormat: Boolean(metadata && !metadata.wrapped && (currentFormat !== originalFormat || replacementWrapped)),
    connected: connected(),
    hasPath: Boolean(metadata?.path),
    canAutoSave: ready && !pending && !editing && !desktopUI?.editingTitle() && !map?.opt.readonly &&
      !locked && !closing && !saving && !reviewPending,
    readOnly: Boolean(map?.opt.readonly),
    saveError,
    saveNotice,
    revision
  }
}

function reportState(state = editorState()) {
  if (!desktop) return state
  const summary = JSON.stringify(state)
  if (lastReported !== summary) {
    lastReported = summary
    desktop.reportState(state)
  }
  if (ready && connected() && lastServiceDirty !== state.dirty) {
    lastServiceDirty = state.dirty
    send({ type: 'state', dirty: state.dirty })
  }
  desktopUI.updateState(state, closing || applying || exporting)
  return state
}

function documentSnapshot() {
  const data = map.getData(true)
  return desktopUI?.documentSnapshot?.(data) ?? data
}

function sync() {
  const data = documentSnapshot()
  const next = signature(data)
  if (desktop) currentFormat = formatSignature(data)
  if (next !== currentSignature) {
    currentSignature = next
    revision += 1
  }
  if (!desktop && !saving && connected() && copyButton.hidden &&
      (next !== savedSignature || status.textContent === '有未保存的修改')) {
    status.textContent = next !== savedSignature ? '有未保存的修改' : '已保存'
  }
  if (desktop) reportState()
  return { data, revision: `${metadata.session}/${revision}` }
}

function busy() {
  return applying || saving || closing || exporting || localEditBusy() ||
    map.renderer.textEdit.isShowTextEdit() || desktopUI?.editingTitle() || desktopUI?.hasPendingEdits()
}

function stripHtml(text) {
  const template = document.createElement('template')
  template.innerHTML = text
  for (const element of template.content.querySelectorAll('br')) element.replaceWith('\n')
  for (const element of template.content.querySelectorAll('.ql-formula[data-value]')) {
    element.replaceWith(`$${element.dataset.value}$`)
  }
  return template.content.textContent.trim()
}

function nodeTitle(data) {
  return data.richText ? stripHtml(data.text) : data.text
}

function encodeText(text, rich) {
  if (!rich) return text
  const paragraph = document.createElement('p')
  paragraph.textContent = text
  return paragraph.outerHTML
}

function serialize(data, wrapped = metadata.wrapped) {
  return `${JSON.stringify(wrapped ? { ...extraFields, ...data } : data.root, null, 2)}\n`
}

function settleLocalEdit() {
  if (!ready || localEditBusy() || applying || exporting) return false
  desktopUI?.settleEdits()
  map.renderer.textEdit.hideEditTextBox()
  return sync()
}

function titleDocument() {
  document.title = `${metadata.name} · ${productName}`
  documentName.textContent = metadata.name
  documentName.title = metadata.path ?? metadata.name
}

function prepareAttachmentMove(data, fromDirectory, toDirectory) {
  const command = map.command
  command.originAddHistory()
  const history = command.history
  const updatedHistory = history.map(source => {
    if (!source.includes('"attachmentUrl":')) return source
    const tree = JSON.parse(source)
    const apply = prepareAttachmentRebase(tree, fromDirectory, toDirectory)
    if (!apply) return source
    apply()
    return JSON.stringify(tree)
  })
  const updateCanvas = prepareAttachmentRebase(map.renderer.renderTree, fromDirectory, toDirectory)
  const updateSnapshot = prepareAttachmentRebase(data.root, fromDirectory, toDirectory)
  if (!updateCanvas && !updateSnapshot && updatedHistory.every((source, index) => source === history[index])) return
  const root = updateSnapshot ? structuredClone(data.root) : data.root
  if (updateSnapshot) prepareAttachmentRebase(root, fromDirectory, toDirectory)()
  const resume = !command.isPause
  return {
    data: { ...data, root },
    pause: () => command.pause(),
    finish(saved) {
      if (saved) {
        updateCanvas?.()
        updateSnapshot?.()
        updatedHistory.forEach((source, index) => { history[index] = source })
      }
      if (resume) command.recovery()
    }
  }
}

function finishSave(message, isConnected = connected()) {
  const completed = saving
  if (!completed || completed.id !== message.requestId) return
  saving = null
  completed.attachmentMove?.finish(!message.error)
  saveButton.disabled = !isConnected
  if (message.error) {
    if (desktop) saveError = message.error
    else {
      status.textContent = message.error.message
      copyButton.hidden = false
    }
    completed.reject(error(message.error.code, message.error.message))
  } else {
    if (desktop && Object.hasOwn(message, 'path')) {
      if (metadata.path !== message.path || metadata.wrapped !== completed.wrapped) revision += 1
      metadata.path = message.path
      metadata.name = message.name
      metadata.wrapped = completed.wrapped
      titleDocument()
    }
    savedSignature = completed.signature
    replaced = replacementWrapped = false
    reviewPending = false
    const sanitizedNotice = '已保存。部分内容在保存时经过调整或移除，重新打开导图可查看保存结果。'
    if (desktop) {
      saveError = null
      saveNotice = message.sanitized ? sanitizedNotice : null
    } else copyButton.hidden = true
    sync()
    if (!desktop) {
      status.textContent = editorState().dirty ? '有未保存的修改' : message.sanitized ? sanitizedNotice : '已保存'
    }
    completed.resolve({ id: metadata.id, name: metadata.name, path: metadata.path, sanitized: Boolean(message.sanitized), ...editorState() })
  }
  reportState()
}

function save({ grant, convert = false, fromDirectory, toDirectory } = {}) {
  if (!ready || !connected()) throw error('DISCONNECTED', '连接已断开。请保存当前导图的副本。')
  if (saving) return saving.promise
  const snapshot = settleLocalEdit()
  if (!snapshot) throw error('EDITOR_BUSY', '请先完成当前编辑再保存。')
  if (desktop && typeof grant !== 'string') throw error('SAVE_GRANT_REQUIRED', '请选择保存位置后重试。')
  const wrapped = metadata.wrapped || (desktop && convert)
  if (desktop && !wrapped && editorState().modifiedFormat) {
    throw error('FORMAT_CONVERSION_REQUIRED', '此文档需要以完整导图格式保存。')
  }
  const attachmentMove = fromDirectory && fromDirectory !== toDirectory
    ? prepareAttachmentMove(snapshot.data, fromDirectory, toDirectory) : undefined
  const data = attachmentMove?.data ?? snapshot.data
  const source = serialize(data, wrapped)
  let resolve
  let reject
  const promise = new Promise((success, failure) => {
    resolve = success
    reject = failure
  })
  attachmentMove?.pause()
  saving = { id: crypto.randomUUID(), signature: signature(data), wrapped, promise, resolve, reject, attachmentMove }
  const { id: requestId } = saving
  saveButton.disabled = true
  if (desktop) {
    saveError = null
    saveNotice = null
  } else status.textContent = '正在保存…'
  try {
    send({ type: 'save', requestId, source, ...(desktop ? { grant } : {}) })
  } catch {
    finishSave({ requestId, error: { code: 'DISCONNECTED', message: '保存时连接断开。请保存当前导图的副本。' } })
  }
  reportState()
  return promise
}

function waitForRender() {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer)
      map.off('node_tree_render_end', done)
      resolve()
    }
    const timer = setTimeout(() => {
      map.off('node_tree_render_end', done)
      reject(error('RENDER_TIMEOUT', '画布尚未确认，请先重新读取文档。'))
    }, 4000)
    map.on('node_tree_render_end', done)
  })
}

async function run(action, input) {
  if (!ready) throw error('NOT_READY', '画布正在加载。')
  if (applying) throw error('EDITOR_BUSY', '画布正在提交上一次操作。')
  const snapshot = sync()
  if (action === 'read' || action === 'find') {
    const nodes = describeNodes(indexNodes(snapshot.data.root), stripHtml, action === 'find' ? input.query : '')
    return {
      documentId: metadata.id,
      name: metadata.name,
      path: metadata.path,
      revision: snapshot.revision,
      dirty: editorState().dirty,
      nodes: nodes.slice(0, input.limit ?? 100),
      total: nodes.length
    }
  }
  if (busy() || map.opt.readonly) throw error('EDITOR_BUSY', '请先完成正在输入、拖动或保存的操作，并确认文档可编辑。')
  if (input.revision !== snapshot.revision) throw error('REVISION_CONFLICT', '文档已有新的编辑。请重新读取再提交。')
  const changes = applyOperations(snapshot.data.root, input.operations, () => crypto.randomUUID(), encodeText, map.richText)
  applying = true
  app.inert = true
  saveButton.disabled = true
  reportState()
  try {
    map.command.originAddHistory()
    const rendered = waitForRender()
    if (desktop && changes.length) reviewPending = true
    map.updateData(snapshot.data.root)
    await rendered
    map.command.originAddHistory()
    return { documentId: metadata.id, revision: sync().revision, changes, saved: false }
  } finally {
    applying = false
    app.inert = closing
    saveButton.disabled = !connected()
    reportState()
  }
}

function openDocument(message) {
  metadata = message
  titleDocument()
  extraFields = message.wrapped ? message.value : {}
  const data = message.wrapped ? message.value : { root: message.value }
  const initial = {
    ...data,
    layout: data.layout ?? 'logicalStructure',
    theme: { template: 'default', config: {}, ...data.theme }
  }
  window.takeOverAppMethods = {
    getMindMapData: () => initial,
    getMindMapConfig: () => ({}),
    saveMindMapData: () => { if (map) sync() },
    saveMindMapConfig: () => {},
    getLanguage: () => 'zh',
    saveLanguage: () => {},
    getLocalConfig: () => ({ enableAi: false, enableDragImport: false, openNodeRichText: Boolean(initial.root.data.richText) }),
    saveLocalConfig: () => {}
  }
  window.$bus.$once('app_inited', instance => {
    map = instance
    for (const method of ['setData', 'setFullData']) {
      const previous = map[method].bind(map)
      map[method] = value => {
        try {
          cleanDocument(value)
        } catch (error) {
          status.textContent = error.message
          throw error
        }
        return previous(value)
      }
    }
    sourceEditor = app.__vue__?.$store
    map.updateConfig({
      katexFontPath: `${location.origin}/katex/`,
      ...(desktop ? {
        customCheckEnableShortcut: event => (
          !composing && !event.isComposing && event.target instanceof Element && map.keyCommand.defaultEnableCheck(event)
        ),
        beforeShortcutRun: (shortcut, nodes) => {
          if ((shortcut !== 'Del' && shortcut !== 'Backspace') || !nodes.some(node => node.isRoot)) return false
          const removable = nodes.filter(node => !node.isRoot)
          if (removable.length) map.execCommand('REMOVE_NODE', removable)
          return true
        },
        errorHandler: (_code, failure) => desktopUI.showNotification(failure?.message ?? '导图操作失败。', 'error')
      } : {})
    })
    if (desktop) {
      map.keyCommand.removeShortcut('Control+c|Control+x|Control+v')
      desktopUI.initialize(map, { blank: message.editRoot })
      map.on('before_show_text_edit', () => requestAnimationFrame(() => reportState()))
      map.on('node_text_edit_change', () => reportState())
      map.on('hide_text_edit', () => { if (ready) sync() })
    }
    if (map.formula) {
      map.formula.removeStyle()
      map.formula.addStyle()
    }
    map.on('node_tree_render_end', () => {
      if (ready) {
        const { data } = sync()
        desktopUI?.refresh(data, currentSignature)
        return
      }
      ready = true
      const data = documentSnapshot()
      currentSignature = signature(data)
      if (!message.needsSave) savedSignature = currentSignature
      originalFormat = currentFormat = formatSignature(data)
      map.command.originAddHistory()
      saveButton.disabled = false
      exportButton.disabled = false
      if (!desktop) status.textContent = '已打开'
      if (connected()) send({ type: 'ready' })
      desktopUI?.refresh(data, currentSignature)
      reportState()
      if (desktop && message.editRoot) requestAnimationFrame(() => {
        if (closing || document.activeElement !== document.body) return
        const root = map.renderer.root
        root.active()
        void map.renderer.textEdit.show({ node: root, isInserting: true })
      })
    })
    map.render()
  })
  window.initApp()
}

ws?.addEventListener('message', async event => {
  const message = JSON.parse(event.data)
  if (message.type === 'open') openDocument(message)
  if (message.type === 'unavailable') status.textContent = message.message
  if (message.type === 'saved') finishSave(message)
  if (message.type === 'request') {
    const { requestId } = message
    try {
      const result = await run(message.action, message.input)
      if (ws.readyState === WebSocket.OPEN) send({ type: 'result', requestId, result })
    } catch (error) {
      if (ws.readyState === WebSocket.OPEN) {
        send({ type: 'result', requestId, error: { code: error.code ?? 'FAILED', message: error.message } })
      }
    }
  }
})

ws?.addEventListener('close', () => {
  saveButton.disabled = true
  if (map) {
    const message = `连接已断开。你仍可${desktop ? '保存' : '下载'}当前导图的副本。`
    if (saving) finishSave({ requestId: saving.id, error: { code: 'DISCONNECTED', message } }, false)
    if (!desktop) {
      status.textContent = message
      copyButton.hidden = false
    }
  } else if (!status.textContent) {
    status.textContent = `打开链接已失效。请从${desktop ? '首页' : '「文件」'}重新打开导图。`
  }
  reportState()
})

function saveFromBrowser() {
  if (!ready || !connected() || saving || applying) return
  try {
    save().catch(() => {})
  } catch (failure) {
    status.textContent = failure.message
  }
}

async function desktopAction(action, args) {
  try {
    return await desktop.action(action, args)
  } catch (failure) {
    return { ok: false, code: failure.code ?? 'FAILED', message: failure.message }
  }
}

function copySource({ previewed = false, fromDirectory, toDirectory } = {}) {
  const snapshot = settleLocalEdit()
  if (!snapshot) throw error('EDITOR_BUSY', '请先完成当前编辑再保存副本。')
  if (previewed) currentExport('smm')
  let { data } = snapshot
  if (fromDirectory && fromDirectory !== toDirectory) {
    const root = structuredClone(data.root)
    prepareAttachmentRebase(root, fromDirectory, toDirectory)?.()
    data = { ...data, root }
  }
  return serialize(data, metadata.wrapped || (desktop && editorState().modifiedFormat))
}

function setClosing(value) {
  closing = value
  app.inert = closing || applying || exporting
  reportState()
}

async function prepareClose({ automatic = false } = {}) {
  if (automatic && !editorState().canAutoSave) return editorState()
  if (localEditBusy() || applying || exporting) return reportState()
  setClosing(true)
  try {
    if (saving) await saving.promise
    const snapshot = settleLocalEdit()
    const state = { ...reportState(), ...(automatic ? { canAutoSave: true } : {}) }
    return snapshot && !metadata.path
      ? { ...state, rootTitle: nodeTitle(snapshot.data.root.data) }
      : state
  } catch (failure) {
    setClosing(false)
    throw failure
  }
}

async function replaceDocument({ wrapped, value }) {
  if (!ready || !closing || map.opt.readonly || localEditBusy()) {
    throw error('EDITOR_BUSY', '请先结束当前编辑，再导入文件。')
  }
  const imported = wrapped ? value : { root: value }
  const data = {
    ...imported,
    layout: imported.layout ?? 'logicalStructure',
    theme: { template: 'default', config: {}, ...imported.theme }
  }
  cleanDocument(data)
  const previous = documentSnapshot()
  const previousRichText = Boolean(map.richText)
  const rendered = waitForRender()
  try {
    map.setDocumentRichTextMode(Boolean(data.root.data.richText))
    map.setFullData(data)
    await rendered
  } catch (failure) {
    void rendered.catch(() => {})
    map.setDocumentRichTextMode(previousRichText)
    map.setFullData(previous)
    throw failure
  }
  extraFields = wrapped ? value : {}
  replacementWrapped = wrapped
  replaced = true
  saveError = null
  saveNotice = null
  revision += 1
  sync()
  map.command.originAddHistory()
  map.view.fit()
}

async function whileExporting(render, signal) {
  const snapshot = settleLocalEdit()
  if (!snapshot || closing) throw error('EDITOR_BUSY', '请先完成当前编辑再导出。')
  exporting = true
  app.inert = true
  reportState()
  let timer
  let abort
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(error('EXPORT_TIMEOUT', '导出准备超时。请重试。')), 60_000)
      if (signal) {
        abort = () => reject(signal.reason)
        if (signal.aborted) abort()
        else signal.addEventListener('abort', abort, { once: true })
      }
    })
    return await Promise.race([timeout, render(snapshot.data)])
  } finally {
    clearTimeout(timer)
    if (abort) signal.removeEventListener('abort', abort)
    exporting = false
    app.inert = closing || applying
    reportState()
  }
}

function exportBase64(artifact) {
  const base64 = /^data:[^,]*;base64,([a-z\d+/]+=*)$/i.exec(artifact)?.[1]
  if (!base64) throw error('EXPORT_FAILED', '无法生成导出文件。')
  return base64
}

async function prepareExport(format, signal) {
  preparedExport = undefined
  if (format === 'html') {
    const result = await whileExporting(async ({ root }) => {
      const exportRevision = revision
      return { ...await createHtmlExport(root, node => nodeTitle(node.data)), revision: exportRevision }
    }, signal)
    signal.throwIfAborted()
    preparedExport = { format, revision: result.revision, artifact: result.html }
    return { nodeCount: result.nodeCount, branchCount: result.branchCount }
  }
  const result = await whileExporting(async () => ({
    format, revision,
    artifact: format === 'smm' ? '' : await map.export(format === 'md' ? 'md' : 'png', false, productName)
  }), signal)
  signal.throwIfAborted()
  if (format === 'smm') {
    preparedExport = result
    return {}
  }
  const base64 = exportBase64(result.artifact)
  preparedExport = result
  if (format !== 'md') return { image: result.artifact }
  const sample = base64.slice(0, 8192)
  const truncated = sample.length < base64.length
  const text = new TextDecoder().decode(Uint8Array.fromBase64(sample), { stream: truncated })
  return { text, truncated }
}

function currentExport(format) {
  if (preparedExport?.format !== format || preparedExport.revision !== revision) {
    throw error('EXPORT_CHANGED', '导图已更新，请刷新预览后再导出。')
  }
  return preparedExport.artifact
}

function exportDesktop(format, previewed, pdfLayout) {
  if (format === 'markdown') format = 'md'
  if (!['md', 'png', 'pdf', 'html'].includes(format)) throw error('INVALID_EXPORT_FORMAT', '请选择支持的导出格式。')
  return whileExporting(async ({ root }) => {
    const prepared = previewed ? currentExport(format) : null
    if (format === 'html') {
      if (prepared) return { html: prepared }
      const { html } = await createHtmlExport(root, node => nodeTitle(node.data))
      return { html }
    }
    if (format === 'pdf' && pdfLayout === 'a4') {
      if (!prepared) throw error('EXPORT_CHANGED', '请先生成 PDF 预览。')
      return { base64: exportBase64(prepared) }
    }
    const artifact = !prepared ? await map.export(format, false, productName)
      : format === 'pdf' ? await map.doExportPDF.pdf(prepared) : prepared
    return { base64: exportBase64(artifact) }
  })
}

function textField(target) {
  return target instanceof Element && target.closest('input:not([type="button"]), textarea, [contenteditable="true"]')
}

async function pasteImageChild(image, parent, canApply) {
  try {
    const { url, width, height } = await readBitmap(image)
    if (!canApply()) return
    const richText = Boolean(map.richText)
    map.command.originAddHistory()
    map.execCommand('INSERT_CHILD_NODE', false, [parent], {
      text: encodeText('图片', richText),
      richText,
      image: url,
      imageTitle: '',
      imageSize: { width, height, custom: false }
    })
    map.command.originAddHistory()
  } catch (failure) {
    if (canApply()) desktopUI.showNotification(failure?.message || '无法粘贴图片。请重新复制图片后重试。', 'error')
  }
}

function handleCanvasClipboard(event) {
  const { clipboardData, target, type } = event
  if (!event.isTrusted || event.defaultPrevented || !clipboardData || !ready || map.opt.disabledClipboard ||
      busy() || document.querySelector('dialog[open]') || !(target instanceof Element) ||
      target.isContentEditable || textField(target) || !window.getSelection()?.isCollapsed) return
  if (target !== document.body && !map.el.contains(target) &&
      !target.closest('.editor-tree-node[aria-current="true"]')) return
  if (map.opt.readonly && type !== 'copy') return

  const { renderer } = map
  if (type === 'paste') {
    const text = clipboardData.getData('text/plain')
    const image = !text && Array.from(clipboardData.items).find(item => item.kind === 'file' && item.type.startsWith('image/'))
      ?.getAsFile()
    if (!text && !image) return
    event.preventDefault()
    if (!renderer.activeNodeList.length) renderer.root.active()
    const selection = [...renderer.activeNodeList]
    const canApply = () => !busy() && !map.opt.readonly && !document.querySelector('dialog[open]') &&
      !textField(document.activeElement) &&
      selection.length === renderer.activeNodeList.length &&
      selection.every((node, index) => node === renderer.activeNodeList[index])
    if (text) void renderer.paste({ text }, canApply)
    else {
      const parent = selection.find(node => !node.isGeneralization)
      if (parent) void pasteImageChild(image, parent, canApply)
    }
    return
  }

  if (!renderer.activeNodeList.length) return
  const writeClipboard = nodes => {
    try {
      const text = JSON.stringify({ simpleMindMap: true, data: nodes })
      if (text.length > maximumDocumentBytes || new Blob([text]).size > maximumDocumentBytes) {
        desktopUI.showNotification('所选节点过大，无法复制到剪贴板。', 'error')
        return false
      }
      clipboardData.setData('text/plain', text)
    } catch {
      desktopUI.showNotification('无法复制节点。请重试。', 'error')
      return false
    }
    event.preventDefault()
    return true
  }
  if (type === 'cut') map.execCommand('CUT_NODE', undefined, writeClipboard)
  else writeClipboard(renderer.copyNode())
}

function historyStep(undo) {
  if (!ready || closing || exporting || applying || composing || map.opt.readonly) return
  if (textField(document.activeElement)) {
    if (map.richText?.quill?.history && map.renderer.textEdit.isShowTextEdit()) {
      const history = map.richText.quill.history
      if (undo) history.undo()
      else history.redo()
    } else {
      document.execCommand(undo ? 'undo' : 'redo')
    }
    return
  }
  if (busy()) return
  if (undo) map.command.originAddHistory()
  map.execCommand(undo ? 'BACK' : 'FORWARD')
}

const desktopCommands = {
  state: () => { settleLocalEdit(); return reportState() },
  'prepare-close': prepareClose,
  'cancel-close': () => setClosing(false),
  save,
  copy: args => ({ source: copySource(args) }),
  replace: replaceDocument,
  export: ({ format, previewed, pdfLayout }) => exportDesktop(format, previewed, pdfLayout),
  'open-export': ({ format }) => desktopUI.openExport(format),
  'focus-search': () => desktopUI.focusSearch(),
  'leave-presentation': () => desktopUI.leavePresentation?.(),
  undo: () => historyStep(true),
  redo: () => historyStep(false)
}

desktop?.onRequest(async ({ id, command, args }) => {
  try {
    if (!Object.hasOwn(desktopCommands, command)) throw error('UNKNOWN_COMMAND', '未知的编辑器操作。')
    const result = await desktopCommands[command](args)
    desktop.respond({ id, result })
  } catch (failure) {
    desktop.respond({ id, error: { code: failure.code ?? 'FAILED', message: failure.message } })
  }
})
desktop?.onFileResult?.(result => {
  if (['save', 'save-as', 'auto-save'].includes(result.action)) {
    if (result.canceled) return
    saveError = result.ok ? null : { code: result.code, message: result.message }
    if (result.ok && saveNotice) desktopUI.showNotification(saveNotice)
    reportState()
    return
  }
  if (result.ok && result.path) desktopUI.showNotification(`已导出 ${result.name}`, 'success', result.path)
  else if (!result.ok && !result.canceled) desktopUI.showNotification(result.message, 'error')
})
reportState()

saveButton.addEventListener('click', () => desktop ? desktopAction('save') : saveFromBrowser())
exportButton.addEventListener('click', () => window.$bus.$emit('showExport'))
copyButton.addEventListener('click', () => {
  if (desktop) {
    void desktopAction('save-copy').then(result => {
      if (result?.ok) desktopUI.showNotification(`已保存副本 ${result.name}`, 'success', result.path)
      else if (result && !result.canceled) desktopUI.showNotification(result.message, 'error')
    })
    return
  }
  if (!ready) return
  const url = URL.createObjectURL(new Blob([copySource()], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = metadata.name.replace(/\.smm$/i, ' - 副本.smm')
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})

document.addEventListener('compositionstart', () => { composing = true; reportState() }, true)
document.addEventListener('compositionend', () => { composing = false; reportState() }, true)
if (desktop) {
  document.addEventListener('pointerdown', event => {
    const { target } = event
    if (!ready || !event.isTrusted || event.button !== 0 || !(target instanceof Element) ||
        target.isContentEditable || textField(target)) return
    if (!map.el.contains(target) && !target.closest('.editor-tree-node')) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed) selection.removeAllRanges()
  }, true)
  for (const type of ['copy', 'cut', 'paste']) document.addEventListener(type, handleCanvasClipboard)
  document.addEventListener('click', event => {
    const link = event.target instanceof Element && event.target.closest('a, svg a')
    if (!link) return
    const href = link.getAttribute('href') ?? link.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
    if (!href) return
    event.preventDefault()
    const url = safeLink(href)
    if (url && event.isTrusted && !closing) desktopAction('open-link', { url })
  }, true)
}
window.addEventListener('keydown', event => {
  if (desktop && (composing || event.isComposing || event.keyCode === 229)) return
  if (desktop && (closing || applying || exporting)) {
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  if (!map || event.altKey || !(event.ctrlKey || event.metaKey)) return
  const key = event.key.toLowerCase()
  if (key === 's' || (desktop && key === 'f')) {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (key === 'f') desktopUI.focusSearch()
    else if (desktop) desktopAction(event.shiftKey ? 'save-as' : 'save')
    else saveFromBrowser()
  }
  if ((key === 'z' || key === 'y') && !textField(event.target) && !busy()) {
    event.preventDefault()
    event.stopImmediatePropagation()
    historyStep(key === 'z' && !event.shiftKey)
  }
}, true)
window.addEventListener('beforeunload', event => {
  if (desktop || !ready) return
  sync()
  if (saving || currentSignature !== savedSignature || map.renderer.textEdit.isShowTextEdit()) {
    event.preventDefault()
    event.returnValue = ''
  }
})
