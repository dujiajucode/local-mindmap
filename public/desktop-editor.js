import { indexNodes } from './tree.js'
import { createEditorInsert } from './editor-insert.js'
import { rootFilenameStem } from './document-data.js'
import { planPdfPages } from './pdf-layout.js'

const icons = {
  back: 'm9 6-6 6 6 6M3 12h18',
  save: 'M5 3h12l3 3v15H4V3h1Zm3 0v6h8V3M8 21v-8h8v8',
  export: 'M12 15V3m-4 4 4-4 4 4M5 13v7h14v-7',
  more: 'M4 12h1m6 0h1m6 0h1',
  chevron: 'm6 9 6 6 6-6',
  undo: 'm8 5-5 5 5 5m-5-5h12a5 5 0 0 1 5 5v3',
  redo: 'm16 5 5 5-5 5m5-5H9a5 5 0 0 0-5 5v3',
  child: 'M5 4v12h8m3-5v10m-5-5h10',
  sibling: 'M4 7h8M4 17h8m5-10v10m-5-5h10',
  add: 'M12 5v14M5 12h14',
  outline: 'M3 5h18v14H3zM9 5v14m3-9h6m-6 4h6',
  search: 'M15.5 15.5 21 21M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  inspector: 'M3 5h18v14H3zM14 5v14m3-9h1m-1 4h1',
  close: 'm6 6 12 12M18 6 6 18',
  minus: 'M5 12h14',
  fit: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 9h8v6H8z',
  focus: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
  map: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16',
  play: 'M5 4h14v13H5zM9 21h6m-3-4v4m-2-13 4 2.5-4 2.5V8Z',
  view: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'
}

function element(tag, className, text) {
  const control = document.createElement(tag)
  if (className) control.className = className
  if (text) control.textContent = text
  return control
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'editor-icon')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', icons[name])
  svg.append(path)
  return svg
}

function button(label, { glyph, title = label, iconOnly = false } = {}) {
  const control = element('button', 'editor-button')
  control.type = 'button'
  control.title = title
  control.setAttribute('aria-label', label)
  if (glyph) control.append(icon(glyph))
  if (!iconOnly) control.append(element('span', 'editor-button-label', label))
  else control.classList.add('editor-icon-button')
  return control
}

function choices(label, options) {
  const select = element('select')
  select.setAttribute('aria-label', label)
  for (const [value, text] of options) select.add(new Option(text, value))
  return select
}

function cleanSnapshot(root) {
  if (!root) return root
  delete root.data.needUpdate
  for (const child of root.children ?? []) cleanSnapshot(child)
  return root
}

export function createDesktopEditor({
  documentName, status, saveButton, copyButton, action, previewExport, discardExport, isComposing, changed, titleOf
}) {
  const body = document.body
  body.classList.add('desktop-editor')
  const compact = window.matchMedia('(max-width: 920px)')
  const mac = /Mac/i.test(navigator.userAgentData?.platform ?? navigator.platform)
  const command = mac ? '⌘' : 'Ctrl+'
  const shiftCommand = mac ? '⇧⌘' : 'Ctrl+Shift+'
  const returnKey = mac ? 'Return' : 'Enter'

  const bar = documentName.closest('header')
  const back = button('首页', { glyph: 'back', title: '返回首页' })
  const documentGlyph = element('img', 'editor-document-icon')
  documentGlyph.alt = ''
  documentGlyph.src = new URL('./sizhi-smm-file.svg', import.meta.url).href
  const identity = element('div', 'editor-document-identity')
  const statusRow = element('div', 'editor-document-status')
  const statusDot = element('span', 'editor-status-dot')
  statusDot.setAttribute('aria-hidden', 'true')
  statusRow.append(statusDot, status)
  identity.append(documentName, statusRow)
  const firstNodeTip = element('div', 'editor-first-node-tip')
  firstNodeTip.setAttribute('role', 'note')
  firstNodeTip.hidden = true
  let firstNodeTipSeen = false
  const dismissTip = button('关闭快捷键提示', { glyph: 'close', iconOnly: true })
  const tipText = element('span')
  tipText.append('编辑完成后，', element('kbd', '', 'Tab'), ' 添加子节点，', element('kbd', '', returnKey), ' 添加同级节点')
  firstNodeTip.append(tipText, dismissTip)
  saveButton.className = 'editor-button editor-primary'
  saveButton.title = `保存（${command}S）`
  saveButton.prepend(icon('save'))
  copyButton.className = 'editor-button'
  copyButton.textContent = '保存副本…'
  const saveAs = button('另存为…', { title: `另存为（${shiftCommand}S）` })
  const importFile = button('导入并替换…')
  const exportButton = button('导出', { glyph: 'export' })
  const exportFormats = new Map([
    ['png', ['PNG 图片', '按当前展开状态生成图片，可直接分享或插入文档。']],
    ['pdf', ['PDF 文档', '把当前画面作为图片保存到 PDF，可选整图一页或 A4 横向分页。']],
    ['html', ['交互式 HTML', '保留所有分支和当前折叠状态。离线打开后，点击分支标题即可展开或折叠。']],
    ['smm', ['导图文件', '保存一份可继续编辑的 .smm 副本。']],
    ['md', ['Markdown 大纲', '将节点标题按层级导出为 Markdown 大纲。']]
  ])
  const moreFiles = button('文件操作', { glyph: 'more', iconOnly: true })
  const historyButton = button('历史版本…')
  const shortcutsButton = button('键盘快捷键')
  const aboutButton = button('关于思枝')
  aboutButton.setAttribute('aria-haspopup', 'dialog')

  const undo = button('撤销', { glyph: 'undo', title: `撤销（${command}Z）`, iconOnly: true })
  const redo = button('重做', { glyph: 'redo', title: `重做（${shiftCommand}Z）`, iconOnly: true })
  const child = button('子节点', { glyph: 'child', title: '添加子节点（Tab）' })
  const sibling = button('同级节点', { glyph: 'sibling', title: `添加同级节点（${returnKey}）` })
  const insertButton = button('插入', { glyph: 'add' })
  const parent = button('父节点')
  const summary = button('概要')
  const note = button('节点备注')
  const insertImage = button('图片…')
  const insertLink = button('超链接…')
  const insertAttachment = button('节点附件…')
  const insertTable = button('备注表格…')
  const insertFormula = button('公式…')
  const nodeOptions = button('节点操作', { glyph: 'more', iconOnly: true })
  const renameNode = button('编辑标题')
  const inspectNode = button('节点样式')
  const fold = button('折叠分支')
  const remove = button('删除节点', { title: '删除选中节点（Delete）' })
  remove.classList.add('editor-danger')
  const find = button('查找节点', { glyph: 'search', title: `查找节点（${command}F）`, iconOnly: true })
  find.classList.add('editor-search-toggle')
  const outline = button('大纲', { glyph: 'outline' })
  const appearance = button('属性', { glyph: 'inspector', title: '打开或收起属性面板' })
  const toolbar = element('nav', 'editor-toolbar')
  toolbar.setAttribute('aria-label', '导图工具')

  const navigation = element('aside', 'editor-panel editor-navigation')
  navigation.id = 'editor-navigation'
  navigation.setAttribute('aria-label', '导图大纲')
  const search = element('input', 'editor-search-input')
  search.type = 'search'
  search.placeholder = `查找节点（${command}F）`
  search.maxLength = 1024
  search.setAttribute('aria-label', '查找节点')
  const searchBox = element('div', 'editor-search-box')
  searchBox.append(icon('search'), search)
  const navSummary = element('span', 'editor-node-count')
  const showReplace = button('替换')
  const replacePanel = element('div', 'editor-replace')
  replacePanel.id = 'editor-replace'
  replacePanel.hidden = true
  showReplace.setAttribute('aria-controls', replacePanel.id)
  showReplace.setAttribute('aria-expanded', 'false')
  const replacement = element('input')
  replacement.placeholder = '替换为'
  replacement.maxLength = 256 * 1024
  replacement.setAttribute('aria-label', '替换为')
  const replaceCurrent = button('替换此节点')
  const replaceAll = button('全部替换')
  const replaceActions = element('div', 'editor-replace-actions')
  replaceActions.append(replaceCurrent, replaceAll)
  const replaceHint = element('p', 'editor-replace-hint', '可替换普通文本节点中的文字。')
  replacePanel.append(replacement, replaceActions, replaceHint)
  const list = element('ul', 'editor-node-list')
  list.setAttribute('aria-label', '导图节点')
  const navInfo = element('div', 'editor-nav-info')
  navInfo.append(navSummary, showReplace)

  const inspector = element('aside', 'editor-panel editor-inspector')
  inspector.id = 'editor-inspector'
  inspector.setAttribute('aria-label', '导图属性')
  outline.setAttribute('aria-controls', navigation.id)
  find.setAttribute('aria-controls', navigation.id)
  appearance.setAttribute('aria-controls', inspector.id)

  const formatTab = button('布局与主题')
  const nodeTab = button('节点样式')
  const noteTab = button('节点备注')
  const inspectorTabs = element('div', 'editor-inspector-tabs')
  inspectorTabs.append(nodeTab, formatTab, noteTab)
  const format = element('div', 'editor-format')
  const layoutChoices = [
    ['logicalStructure', '逻辑结构图'], ['mindMap', '双向导图'], ['organizationStructure', '组织结构图'],
    ['catalogOrganization', '目录组织图'], ['timeline', '时间轴'], ['fishbone', '鱼骨图']
  ]
  const themeChoices = [
    ['default', '默认主题'], ['blueSky', '天空蓝'], ['freshGreen', '清新绿'], ['avocado', '牛油果'], ['dark', '暗色']
  ]
  const layout = choices('布局', layoutChoices)
  const theme = choices('主题', themeChoices)
  const layoutPreview = element('img', 'editor-format-preview')
  const themePreview = element('img', 'editor-format-preview')
  layoutPreview.alt = ''
  themePreview.alt = ''
  const layoutLabel = element('label', '', '布局')
  const themeLabel = element('label', '', '主题')
  layoutLabel.append(layout, layoutPreview)
  themeLabel.append(theme, themePreview)
  const themeNotice = element('p', 'editor-format-hint', '切换主题会将整张导图的主题设置替换为所选预设。')
  themeNotice.hidden = true
  const formatNotice = element('p', 'editor-format-notice', '保存为完整导图格式即可保留当前布局和主题。')
  formatNotice.hidden = true
  format.append(layoutLabel, themeLabel, themeNotice, formatNotice)

  const nodeFormat = element('div', 'editor-format')
  const nodeStyleTarget = element('p', 'editor-node-style-target')
  const nodeFields = element('div', 'editor-node-style-fields')
  const shape = choices('形状', [
    ['rectangle', '矩形'], ['roundedRectangle', '圆角矩形'], ['ellipse', '椭圆'], ['diamond', '菱形']
  ])
  const shapeLabel = element('label', '', '形状')
  shapeLabel.append(shape)
  const textColor = element('input')
  const fillColor = element('input')
  textColor.type = fillColor.type = 'color'
  const textColorLabel = element('label', '', '文字颜色')
  const fillColorLabel = element('label', '', '填充颜色')
  textColorLabel.append(textColor)
  fillColorLabel.append(fillColor)
  const colors = element('div', 'editor-color-fields')
  colors.append(textColorLabel, fillColorLabel)
  const bold = button('粗体')
  nodeFields.append(shapeLabel, colors, bold)
  nodeFormat.append(nodeStyleTarget, nodeFields)

  const noteCard = element('div', 'editor-note-card')
  const noteLabel = element('label')
  noteLabel.htmlFor = 'editor-node-note'
  const noteText = element('textarea')
  noteText.id = 'editor-node-note'
  noteText.placeholder = '输入备注，支持 Markdown'
  noteText.maxLength = 256 * 1024
  noteCard.append(noteLabel, noteText)

  const fit = button('适应画布', { glyph: 'fit' })
  const zoomOut = button('缩小', { glyph: 'minus', iconOnly: true })
  const zoomIn = button('放大', { glyph: 'add', iconOnly: true })
  const scale = element('output')
  scale.setAttribute('aria-label', '画布缩放比例')
  const zoom = element('div', 'editor-zoom')
  zoom.append(zoomOut, scale, zoomIn, fit)
  const readOnly = button('只读', { glyph: 'view', title: '切换只读模式' })
  const focusView = button('专注', { glyph: 'focus', title: '切换专注画布' })
  const miniMap = button('小地图', { glyph: 'map', iconOnly: true })
  const present = button('演示', { glyph: 'play', iconOnly: true })
  const exitFocus = button('退出专注', { glyph: 'focus' })
  exitFocus.classList.add('editor-exit-focus')
  exitFocus.hidden = true
  const footer = element('div', 'editor-canvas-tools')
  footer.setAttribute('role', 'group')
  footer.setAttribute('aria-label', '画布视图')
  footer.append(zoom, miniMap, readOnly, present, focusView, exitFocus)

  const presentation = element('div', 'editor-presentation editor-canvas-tools')
  presentation.hidden = true
  const previousSlide = button('上一步')
  const nextSlide = button('下一步')
  const slide = element('output')
  slide.setAttribute('aria-label', '演示进度')
  const exitPresentation = button('退出演示')
  presentation.append(previousSlide, slide, nextSlide, exitPresentation)

  const warning = element('div', 'editor-file-warning')
  const warningMessage = element('span')
  warningMessage.setAttribute('role', 'status')
  const retry = button('重试保存')
  const recover = button('保存副本')
  warning.append(warningMessage, retry, recover)
  warning.hidden = true

  const notification = element('div', 'editor-notification')
  const notificationText = element('span')
  notificationText.setAttribute('role', 'status')
  const reveal = button(mac ? '在访达中显示' : '在文件夹中显示')
  const dismissNotification = button('关闭通知', { glyph: 'close', iconOnly: true })
  notification.append(notificationText, reveal, dismissNotification)
  notification.hidden = true

  let map
  let root
  let state = {}
  let ready = false
  let blocked = false
  let navigationOpen = !compact.matches
  let inspection = null
  let lastInspection = 'format'
  let lastPane = 'navigation'
  let focused = false
  let miniMapWanted = false
  let miniMapVisible = false
  let panelCamera
  let presentationTree
  let presentationCamera
  let fullscreenRestoreTimer
  let noteId
  let noteOriginal = ''
  let activeRow
  let history = [-1, 0]
  let nativeHistory
  let formatHistory = []
  let formatRendering = false
  let rows = new Map()
  let entries = new Map()
  const collapsed = new Set()
  let lastDataSignature
  let editingTitle
  let pendingMenu
  let contextNodeId
  let pointerNode
  let outputPath
  let noticeTimer
  let exporting = false
  let exportSession
  let readOnlyTree
  let previewSelection
  let colorSample
  let readingHistory = false
  let writingHistory = false

  function panelHeader(title, onClose) {
    const header = element('div', 'editor-panel-header')
    const dismiss = button(`收起${title}`, { glyph: 'close', iconOnly: true })
    dismiss.addEventListener('click', onClose)
    header.append(element('h2', '', title), dismiss)
    return header
  }

  function group(...controls) {
    const wrapper = element('div', 'editor-tools')
    wrapper.append(...controls)
    return wrapper
  }

  function closeMenu(restoreFocus = false) {
    if (!pendingMenu) return
    const { trigger, popup } = pendingMenu
    pendingMenu = null
    contextNodeId = null
    trigger?.setAttribute('aria-expanded', 'false')
    if (restoreFocus) {
      if (trigger) trigger.focus()
      else if (popup.contains(document.activeElement)) document.activeElement.blur()
    }
    popup.hidden = true
  }

  function configureMenu(popup, id, label, items) {
    popup.id = id
    popup.hidden = true
    popup.setAttribute('role', 'menu')
    popup.setAttribute('aria-label', label)
    const controls = () => items.filter(item => !item.disabled && !item.hidden)
    for (const item of items) {
      item.setAttribute('role', 'menuitem')
      item.tabIndex = -1
    }
    popup.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault()
        closeMenu(true)
        return
      }
      const available = controls()
      const current = available.indexOf(document.activeElement)
      const last = available.length - 1
      const move = { ArrowDown: current < last ? current + 1 : 0, ArrowUp: current > 0 ? current - 1 : last, Home: 0, End: last }
      if (!Object.hasOwn(move, event.key)) return
      event.preventDefault()
      available[move[event.key]]?.focus()
    })
    return (last = false) => controls().at(last ? -1 : 0)?.focus({ preventScroll: true })
  }

  function menu(id, trigger, content, { align = 'end', chevron = false } = {}) {
    const wrapper = element('div', 'editor-menu-anchor')
    const popup = element('div', `editor-menu editor-menu-${align}`)
    popup.append(...content)
    const items = [...popup.querySelectorAll('button')]
    const focusItem = configureMenu(popup, id, trigger.getAttribute('aria-label'), items)
    trigger.setAttribute('aria-haspopup', 'menu')
    trigger.setAttribute('aria-controls', id)
    trigger.setAttribute('aria-expanded', 'false')
    if (chevron) trigger.append(icon('chevron'))
    const open = (last = false) => {
      closeMenu()
      pendingMenu = { trigger, popup, wrapper }
      trigger.setAttribute('aria-expanded', 'true')
      popup.hidden = false
      focusItem(last)
    }
    trigger.addEventListener('click', () => pendingMenu?.trigger === trigger ? closeMenu(true) : open())
    trigger.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      open(event.key === 'ArrowUp')
    })
    for (const item of items) item.addEventListener('click', () => closeMenu(true), { capture: true })
    wrapper.append(trigger, popup)
    return wrapper
  }

  const contextMenu = element('div', 'editor-menu editor-context-menu')
  const contextItems = new Map()
  for (const [groupIndex, actions] of [
    [renameNode, child, sibling],
    [note, inspectNode, fold],
    [remove]
  ].entries()) {
    if (groupIndex) {
      const separator = element('div', 'editor-menu-separator')
      separator.setAttribute('role', 'separator')
      contextMenu.append(separator)
    }
    for (const action of actions) {
      const item = button(action.getAttribute('aria-label'))
      if (action === remove) item.classList.add('editor-danger')
      item.addEventListener('click', () => {
        const selected = selection()
        const current = editable() && !isComposing() && selected.length === 1 && selected[0].uid === contextNodeId
        closeMenu(true)
        if (current) action.click()
      })
      contextItems.set(action, item)
      contextMenu.append(item)
    }
  }
  const focusContextItem = configureMenu(contextMenu, 'editor-node-context', '节点操作', [...contextItems.values()])

  function openNodeContext(event, node, clientX = event.clientX, clientY = event.clientY) {
    const selected = selection()
    if (!editable() || isComposing() || !node || selected.length !== 1 || node !== selected[0]) return
    event.preventDefault()
    event.stopPropagation()
    closeMenu()
    updateControls()
    for (const [action, item] of contextItems) {
      item.disabled = action.disabled
      const label = action.getAttribute('aria-label')
      item.lastElementChild.textContent = label
      item.setAttribute('aria-label', label)
      item.title = action.title
    }
    contextNodeId = node.uid
    pendingMenu = { popup: contextMenu, wrapper: contextMenu }
    contextMenu.hidden = false
    const { width, height } = contextMenu.getBoundingClientRect()
    const padding = 8
    contextMenu.style.left = `${Math.max(padding, Math.min(clientX + 4, innerWidth - width - padding))}px`
    contextMenu.style.top = `${Math.max(padding, Math.min(clientY + 4, innerHeight - height - padding))}px`
    focusContextItem()
  }

  function dialog(id, title) {
    const container = element('dialog', 'editor-dialog')
    const header = panelHeader(title, () => container.close())
    header.firstElementChild.id = id
    header.lastElementChild.setAttribute('aria-label', `关闭${title}`)
    header.lastElementChild.title = `关闭${title}`
    container.setAttribute('aria-labelledby', id)
    container.append(header)
    return container
  }

  const shortcuts = dialog('editor-shortcuts-title', '键盘快捷键')
  const keyList = element('dl', 'editor-shortcut-list')
  for (const [label, keys] of [
    ['保存', `${command}S`], ['另存为', `${shiftCommand}S`], ['查找节点', `${command}F`],
    ['撤销', `${command}Z`], ['重做', `${shiftCommand}Z`], ['添加子节点', 'Tab'],
    ['添加同级节点', returnKey], ['编辑节点标题', 'F2'], ['打开节点操作菜单', 'Shift+F10'],
    ['删除节点', 'Delete'], ['退出专注', 'Esc']
  ]) {
    const value = element('dd')
    value.append(element('kbd', '', keys))
    keyList.append(element('dt', '', label), value)
  }
  shortcuts.append(keyList)

  const versions = dialog('editor-versions-title', '历史版本')
  const versionForm = element('form', 'editor-version-form')
  const versionLabel = element('input')
  versionLabel.placeholder = '版本名称（可留空）'
  versionLabel.maxLength = 80
  versionLabel.setAttribute('aria-label', '版本名称')
  const makeVersion = button('创建版本')
  makeVersion.type = 'submit'
  versionForm.append(versionLabel, makeVersion)
  const versionStatus = element('p', 'editor-version-status')
  versionStatus.setAttribute('role', 'status')
  const versionList = element('ul', 'editor-version-list')
  versions.append(versionForm, versionStatus, versionList)

  const exportDialog = dialog('editor-export-title', '导出')
  exportDialog.classList.add('editor-export-dialog')
  const exportHeading = exportDialog.firstElementChild.firstElementChild
  const exportClose = exportDialog.firstElementChild.lastElementChild
  const exportFilename = element('div', 'editor-export-filename')
  const exportDescription = element('p', 'editor-export-description')
  const pdfLayout = choices('PDF 版式', [['single', '整图一页'], ['a4', 'A4 横向分页']])
  const pdfSettings = element('label', 'editor-pdf-settings', 'PDF 版式')
  pdfSettings.append(pdfLayout)
  pdfSettings.hidden = true
  const exportStage = element('div', 'editor-export-stage')
  const exportDimensions = element('p', 'editor-export-dimensions')
  const exportStatus = element('p', 'editor-export-status')
  exportStatus.setAttribute('role', 'status')
  const exportCancel = button('取消')
  exportCancel.addEventListener('click', () => exportDialog.close())
  const exportRefresh = button('刷新预览')
  exportRefresh.hidden = true
  const exportConfirm = button('选择位置…')
  exportConfirm.classList.add('editor-export-confirm', 'editor-primary')
  const exportActions = element('div', 'editor-export-actions')
  exportActions.append(exportCancel, exportRefresh, exportConfirm)
  const exportContent = element('div', 'editor-export-content')
  exportContent.append(exportFilename, exportDescription, pdfSettings, exportStage, exportDimensions)
  exportDialog.append(exportContent, exportStatus, exportActions)

  const insert = createEditorInsert({
    dialog, button, edit, canInsertFormula,
    getNode: uid => map?.renderer.findNodeByUid(uid),
    isEditable: () => editable() && !isComposing(),
    chooseAttachment: kind => action('choose-attachment', { kind })
  })

  function exportItem(format) {
    const [label] = exportFormats.get(format)
    const item = button(label)
    item.append(element('span', 'editor-menu-detail', `.${format}`))
    item.addEventListener('click', () => openExport(format))
    return item
  }

  const moreExportLabel = '更多格式'
  const moreExports = element('div', 'editor-menu-group')
  moreExports.setAttribute('role', 'group')
  moreExports.setAttribute('aria-label', moreExportLabel)
  const moreExportHeading = element('div', 'editor-menu-heading', moreExportLabel)
  moreExportHeading.setAttribute('aria-hidden', 'true')
  moreExports.append(moreExportHeading, exportItem('md'))
  const exportItems = [...['png', 'pdf', 'html', 'smm'].map(exportItem), moreExports]
  const fileActions = element('div', 'editor-file-actions')
  fileActions.append(saveButton, menu('editor-exports', exportButton, exportItems, { chevron: true }),
    menu('editor-files', moreFiles, [saveAs, copyButton, importFile, historyButton, shortcutsButton, aboutButton]))
  bar.replaceChildren(back, documentGlyph, identity, firstNodeTip, fileActions)
  const viewTools = group(outline, find, appearance)
  viewTools.classList.add('editor-view-tools')
  toolbar.append(group(undo, redo), group(sibling, child),
    group(menu('editor-insert', insertButton, [parent, summary, note, insertImage, insertLink, insertFormula,
      insertAttachment, insertTable], { align: 'start', chevron: true }),
      menu('editor-node-actions', nodeOptions, [renameNode, inspectNode, fold, remove], { align: 'start' })), viewTools)
  bar.after(toolbar)
  navigation.append(panelHeader('大纲', () => { setNavigation(false); outline.focus() }), searchBox, navInfo, replacePanel, list)
  inspector.append(panelHeader('属性', () => { setInspection(null); appearance.focus() }), inspectorTabs, nodeFormat, format, noteCard)
  body.append(navigation, inspector, footer, warning, notification, contextMenu, shortcuts, versions, exportDialog, ...insert.dialogs)

  function selection() {
    return map?.renderer.activeNodeList ?? []
  }

  function selectedNode() {
    return selection()[0] ?? map?.renderer.root
  }

  function editable() {
    return ready && !blocked && !map.opt.readonly && !presentationTree && !formatRendering
  }

  function canInsertFormula() {
    return Boolean(map?.richText && map?.formula)
  }

  function updateControls() {
    const selected = selection()
    const single = selected.length === 1 ? selected[0] : null
    const canChange = editable()
    const [historyIndex, historyLength] = history
    undo.disabled = !canChange || historyIndex <= 0
    redo.disabled = !canChange || historyIndex >= historyLength - 1
    child.disabled = !canChange || selected.some(node => node.isGeneralization)
    sibling.disabled = !canChange || !selected.some(node => !node.isRoot && !node.isGeneralization)
    parent.disabled = sibling.disabled
    summary.disabled = !canChange || !selected.some(node => !node.isRoot && !node.isGeneralization && !node.checkHasSelfGeneralization())
    insertImage.disabled = insertLink.disabled = insertAttachment.disabled = insertTable.disabled =
      !canChange || !single || single.isGeneralization
    insertFormula.hidden = !canInsertFormula()
    insertFormula.disabled = insertImage.disabled
    remove.disabled = !canChange || !selected.some(node => !node.isRoot)
    fold.disabled = !canChange || !single || single.isRoot || !single.nodeData.children?.length
    const foldLabel = single && !single.getData('expand') ? '展开分支' : '折叠分支'
    fold.lastElementChild.textContent = foldLabel
    fold.setAttribute('aria-label', foldLabel)
    fold.title = foldLabel
    renameNode.disabled = !canChange || !single
    inspectNode.disabled = !canChange || !single
    nodeOptions.disabled = renameNode.disabled && fold.disabled && remove.disabled
    for (const control of [find, outline, appearance, fit, zoomOut, zoomIn, insertButton, note, readOnly, focusView]) {
      control.disabled = !ready || blocked
    }
    miniMap.disabled = !ready || blocked || !map?.miniMap
    readOnly.disabled ||= formatRendering
    present.disabled = !ready || blocked || !map?.demonstrate || Boolean(presentationTree) || formatRendering
    readOnly.setAttribute('aria-pressed', String(Boolean(map?.opt.readonly)))
    readOnly.title = map?.opt.readonly ? '退出只读模式' : '切换只读模式'
    layout.disabled = !canChange
    theme.disabled = !canChange
    noteText.disabled = !noteId
    noteText.readOnly = !canChange
    showReplace.disabled = !canChange
    replacement.disabled = !canChange
    if (!replacePanel.hidden) {
      const match = entries.get(selectedNode()?.uid)?.node
      const query = searchPattern()
      replaceCurrent.disabled = !canChange || !match || match.data.richText || !query?.test(match.data.text)
      replaceAll.disabled = !canChange || !query || ![...rows.keys()].some(uid => !entries.get(uid)?.node.data.richText)
    }
    if (inspection === 'node') showNodeStyle(single)
    if (versions.open) updateVersionActions()
  }

  async function runFile(name, args) {
    try {
      const result = await action(name, args)
      if (result?.ok === false && !result.canceled) showNotification(result.message || '操作未完成。', 'error')
      return result
    } catch (error) {
      showNotification(error.message, 'error')
      return { ok: false, message: error.message }
    }
  }

  function showNotification(message, tone, path) {
    clearTimeout(noticeTimer)
    outputPath = path
    notification.hidden = !message
    notification.dataset.tone = tone ?? 'success'
    notificationText.textContent = message
    reveal.hidden = !outputPath
    reveal.title = path ?? (mac ? '在访达中显示' : '在文件夹中显示')
    if (message && tone === 'success' && !path) noticeTimer = setTimeout(() => showNotification(), 6500)
  }

  function updateExportName(session) {
    const documentStem = documentName.textContent.replace(/\.smm$/i, '')
    session.stem = !state.hasPath && root ? rootFilenameStem(titleOf(root)) : undefined
    const suffix = session.format === 'smm' ? ' - 副本' : ''
    const filename = `${session.stem || documentStem}${suffix}.${session.format}`
    exportFilename.textContent = filename
    exportFilename.title = filename
  }

  function drawExportImage(session) {
    const { width, height, image } = session
    const size = `${width} × ${height} px`
    exportStage.replaceChildren(image)
    exportDimensions.textContent = session.format === 'pdf' ? `1 页 · 图像 ${size}` : size
    exportStatus.textContent = ''
    exportConfirm.disabled = false
    if (session.format !== 'pdf' || pdfLayout.value !== 'a4') return
    try {
      const { tiles } = planPdfPages(width, height)
      const overview = element('div', 'editor-pdf-overview')
      const pageBoundaries = element('div', 'editor-pdf-boundaries')
      pageBoundaries.setAttribute('aria-hidden', 'true')
      for (const [index, tile] of tiles.entries()) {
        const page = element('span', 'editor-pdf-page', String(index + 1))
        page.style.left = `${tile.x / width * 100}%`
        page.style.top = `${tile.y / height * 100}%`
        page.style.width = `${tile.width / width * 100}%`
        page.style.height = `${tile.height / height * 100}%`
        pageBoundaries.append(page)
      }
      overview.append(image, pageBoundaries)
      exportStage.append(overview)
      exportDimensions.textContent = `${tiles.length} 页 A4 横向 · 图像 ${size}`
    } catch (error) {
      exportDimensions.textContent = size
      exportStatus.textContent = error.message || '无法计算分页，请选择整图一页。'
      exportConfirm.disabled = true
    }
  }

  async function renderExportPreview(session) {
    const { format, controller } = session
    const { signal } = controller
    session.image = null
    exportStage.replaceChildren()
    exportStage.hidden = format === 'smm' || format === 'html'
    exportDimensions.textContent = ''
    exportStatus.textContent = '正在生成预览…'
    exportRefresh.hidden = true
    exportConfirm.disabled = true
    pdfLayout.disabled = true
    try {
      const preview = await previewExport(format, signal)
      if (signal.aborted) return
      updateExportName(session)
      if (preview.image) {
        const image = element('img')
        image.alt = '导图导出预览'
        image.src = preview.image
        await image.decode()
        if (signal.aborted) return
        session.image = image
        session.width = image.naturalWidth
        session.height = image.naturalHeight
        drawExportImage(session)
        return
      }
      if (format === 'md') {
        exportStage.append(element('pre', '', preview.text || '（空白大纲）'))
        if (preview.truncated) exportDimensions.textContent = '预览显示开头部分，导出时写入完整大纲。'
      }
      if (format === 'html') exportDimensions.textContent = `${preview.nodeCount} 个节点 · ${preview.branchCount} 个可折叠分支`
      exportStatus.textContent = ''
      exportConfirm.disabled = false
    } catch (error) {
      if (signal.aborted) return
      exportStatus.textContent = error.message || '无法生成预览。'
      exportRefresh.hidden = false
    } finally {
      if (!signal.aborted) pdfLayout.disabled = !session.image
    }
  }

  function openExport(format) {
    if (!exportFormats.has(format) || !ready || blocked || isComposing() || presentationTree || exportSession ||
        document.querySelector('dialog[open]')) return
    const [label, description] = exportFormats.get(format)
    exportDialog.dataset.format = format
    exportHeading.textContent = `导出 · ${label}`
    exportDescription.textContent = description
    pdfSettings.hidden = format !== 'pdf'
    pdfLayout.value = 'single'
    exportSession = { format, controller: new AbortController() }
    updateExportName(exportSession)
    exportDialog.showModal()
    exportContent.scrollTop = 0
    void renderExportPreview(exportSession)
  }

  exportDialog.addEventListener('close', () => {
    exportSession?.controller.abort()
    exportSession = null
    discardExport()
    exportStage.replaceChildren()
    if (!exportButton.disabled) exportButton.focus()
  })
  exportDialog.addEventListener('cancel', event => {
    if (exporting) event.preventDefault()
  })
  exportRefresh.addEventListener('click', () => {
    if (exportSession && !exporting) void renderExportPreview(exportSession)
  })
  pdfLayout.addEventListener('change', () => {
    if (exportSession?.image && !exporting && exportRefresh.hidden) drawExportImage(exportSession)
  })
  exportConfirm.addEventListener('click', async () => {
    if (!exportSession || blocked || isComposing() || exporting) return
    exporting = true
    const { format, stem } = exportSession
    const args = { format, stem, previewed: true }
    if (format === 'pdf') args.pdfLayout = pdfLayout.value
    for (const control of [exportClose, exportCancel, exportConfirm, pdfLayout]) control.disabled = true
    exportStatus.textContent = '请在保存窗口中选择文件位置。'
    try {
      const result = await action('export', args)
      if (result?.ok) {
        exportDialog.close()
        showNotification(`已导出 ${result.name}`, 'success', result.path)
      } else if (result?.canceled) {
        exportStatus.textContent = ''
      } else {
        exportStatus.textContent = result?.message || '无法导出文件。'
        exportRefresh.hidden = result?.code !== 'EXPORT_CHANGED'
      }
    } catch (error) {
      exportStatus.textContent = error.message || '无法导出文件。'
    } finally {
      exporting = false
      exportClose.disabled = exportCancel.disabled = false
      exportConfirm.disabled = !exportRefresh.hidden
      pdfLayout.disabled = !exportRefresh.hidden
    }
  })

  function updatePanels() {
    if (isComposing()) return
    const showNavigation = navigationOpen && !focused && !(compact.matches && inspection && lastPane === 'inspector')
    const showInspector = Boolean(inspection && !focused && !(compact.matches && navigationOpen && lastPane === 'navigation'))
    const panelsChanged = navigation.hidden !== !showNavigation || inspector.hidden !== !showInspector
    const anchor = panelsChanged ? panelSelectionAnchor() : undefined
    navigation.hidden = !showNavigation
    inspector.hidden = !showInspector
    body.classList.toggle('editor-has-nav', showNavigation)
    body.classList.toggle('editor-has-inspector', showInspector)
    body.classList.toggle('editor-is-focused', focused)
    outline.setAttribute('aria-expanded', String(showNavigation))
    find.setAttribute('aria-expanded', String(showNavigation))
    appearance.setAttribute('aria-expanded', String(showInspector))
    nodeTab.setAttribute('aria-pressed', String(inspection === 'node'))
    formatTab.setAttribute('aria-pressed', String(inspection === 'format'))
    noteTab.setAttribute('aria-pressed', String(inspection === 'note'))
    nodeFormat.hidden = inspection !== 'node'
    format.hidden = inspection !== 'format'
    noteCard.hidden = inspection !== 'note'
    exitFocus.hidden = !focused
    focusView.hidden = focused
    readOnly.hidden = focused
    miniMap.hidden = focused
    present.hidden = focused
    updateMiniMap()
    if (showInspector && inspection === 'node') showNodeStyle(selection().length === 1 ? selection()[0] : null)
    if (showInspector && inspection === 'note') showNote()
    drawList()
    if (panelsChanged) keepPanelSelectionVisible(anchor)
  }

  function canRepositionPanelSelection() {
    return ready && !presentationTree && !presentationCamera && document.fullscreenElement !== map.el
  }

  function panelCameraUnchanged(camera) {
    const { x, y, scale } = map.view
    return camera.x === x && camera.y === y && camera.scale === scale
  }

  function panelSelectionAnchor() {
    if (!canRepositionPanelSelection()) return
    const node = previewSelection ?? selection()[0]
    if (!node) return
    if (panelCamera?.uid === node.uid && panelCameraUnchanged(panelCamera)) return node.uid
    const bounds = node.group?.node.getBoundingClientRect()
    const canvas = map.el.getBoundingClientRect()
    if (bounds?.width && bounds.height && bounds.left >= canvas.left && bounds.right <= canvas.right &&
        bounds.top >= canvas.top && bounds.bottom <= canvas.bottom) return node.uid
  }

  function offsetToReveal(start, end, viewportStart, viewportEnd) {
    if (start >= viewportStart && end <= viewportEnd) return 0
    const spare = (viewportEnd - viewportStart) - (end - start)
    if (spare < 0) return (viewportStart + viewportEnd - start - end) / 2
    const margin = Math.min(12, spare / 2)
    return start < viewportStart ? viewportStart + margin - start : viewportEnd - margin - end
  }

  function keepPanelSelectionVisible(uid) {
    panelCamera = undefined
    if (!uid) return
    resizeCanvas()
    const { x, y, scale } = map.view
    const camera = { uid, x, y, scale }
    panelCamera = camera
    map.render(() => {
      if (panelCamera !== camera) return
      panelCamera = undefined
      if (!canRepositionPanelSelection() || isComposing() || !panelCameraUnchanged(camera)) return
      const node = previewSelection ?? selection()[0]
      if (node?.uid !== uid) return
      const bounds = node.group?.node.getBoundingClientRect()
      if (!bounds?.width || !bounds.height) return
      const canvas = map.el.getBoundingClientRect()
      map.view.translateXY(
        offsetToReveal(bounds.left, bounds.right, canvas.left, canvas.right),
        offsetToReveal(bounds.top, bounds.bottom, canvas.top, canvas.bottom)
      )
    })
  }

  function setNavigation(next, focusSearch = false) {
    if (blocked || isComposing()) return
    finishTitle()
    commitNote()
    navigationOpen = next
    if (next) {
      focused = false
      lastPane = 'navigation'
    }
    updatePanels()
    if (focusSearch) {
      search.focus()
      search.select()
    }
  }

  function setInspection(next, target) {
    if (blocked || isComposing()) return
    finishTitle()
    commitNote()
    inspection = next
    if (next) {
      focused = false
      lastInspection = next
      lastPane = 'inspector'
    }
    updatePanels()
    if (next === 'note' && target) showNote(target)
  }

  function setFocusMode(next) {
    if (blocked || isComposing()) return
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    focused = next
    updatePanels()
    if (next) exitFocus.focus()
    else focusView.focus()
  }

  function updateMiniMap() {
    const visible = miniMapWanted && !focused && !presentationTree
    if (visible === miniMapVisible) return
    miniMapVisible = visible
    body.classList.toggle('editor-minimap-open', visible)
    miniMap.setAttribute('aria-pressed', String(visible))
    window.$bus.$emit('toggle_mini_map', visible)
  }

  function resizeCanvas() {
    const { width, height } = map
    map.resize()
    if (presentationTree || document.fullscreenElement === map.el) return
    if (presentationCamera) {
      map.view.setTransformData(presentationCamera.view)
      if (map.width === presentationCamera.width && map.height === presentationCamera.height) presentationCamera = null
      return
    }
    if (width && height) map.view.translateXY?.((map.width - width) / 2, (map.height - height) / 2)
  }

  function endPresentation() {
    if (!presentationTree) return
    presentationTree = null
    presentation.hidden = true
    updateMiniMap()
    updateControls()
    changed()
    requestAnimationFrame(resizeCanvas)
    if (document.fullscreenElement === map.el) {
      queueMicrotask(() => {
        if (document.fullscreenElement === map.el) void document.exitFullscreen().catch(() => {})
      })
    }
    fullscreenRestoreTimer = setTimeout(() => {
      if (document.fullscreenElement === map.el) {
        const { parentNode, nextSibling } = map.el
        if (!parentNode) return
        map.el.remove()
        parentNode.insertBefore(map.el, nextSibling)
      }
      if (presentationCamera) {
        resizeCanvas()
        if (document.fullscreenElement !== map.el) presentationCamera = null
      }
    }, 350)
  }

  async function startPresentation() {
    if (blocked || isComposing() || presentationTree || formatRendering) return
    clearTimeout(fullscreenRestoreTimer)
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    const { width, height } = map.el.getBoundingClientRect()
    presentationCamera = { width, height, view: map.view.getTransformData() }
    presentationTree = cleanSnapshot(map.getData())
    previousSlide.disabled = true
    nextSlide.disabled = true
    slide.value = ''
    updateMiniMap()
    changed()
    try {
      await map.el.requestFullscreen()
      if (!presentationTree) {
        if (document.fullscreenElement === map.el) await document.exitFullscreen()
        return
      }
      map.demonstrate.enter()
      presentation.hidden = false
    } catch {
      endPresentation()
      if (document.fullscreenElement === map.el) void document.exitFullscreen().catch(() => {})
      showNotification('无法进入全屏演示。', 'error')
    }
  }

  function leavePresentation() {
    if (!presentationTree) return
    if (map.demonstrate.isInDemonstrate) map.demonstrate.exit()
    else endPresentation()
  }

  function showNodeStyle(node) {
    nodeFields.hidden = !node
    nodeStyleTarget.textContent = node ? titleOf({ data: node.getData() }) || '空白节点' :
      selection().length > 1 ? '请选择一个节点来查看样式。' : '选择节点后可调整样式。'
    if (!node) return
    const nodeShape = node.getStyle('shape', false) || 'rectangle'
    const unknown = shape.querySelector('[data-custom]')
    if (unknown?.value !== nodeShape) unknown?.remove()
    if (![...shape.options].some(option => option.value === nodeShape)) {
      const option = new Option('当前形状', nodeShape)
      option.dataset.custom = 'true'
      shape.prepend(option)
    }
    shape.value = nodeShape
    colorSample ??= document.createElement('canvas').getContext('2d')
    if (colorSample) {
      for (const [control, style, fallback] of [[textColor, 'color', '#1f2826'], [fillColor, 'fillColor', '#ffffff']]) {
        colorSample.fillStyle = fallback
        colorSample.fillStyle = node.getStyle(style, false) ?? fallback
        const current = colorSample.fillStyle
        control.value = /^#[a-f0-9]{6}$/i.test(current) ? current : fallback
      }
    }
    bold.setAttribute('aria-pressed', String(node.getStyle('fontWeight', false) === 'bold'))
    for (const control of [shape, textColor, fillColor, bold]) control.disabled = !editable()
  }

  function preview(image, options, value) {
    image.hidden = !options.some(option => option[0] === value)
    const source = `/dist/img/${value}.jpg`
    if (!image.hidden && image.getAttribute('src') !== source) image.src = source
  }

  function currentFormat() {
    return { layout: map.getLayout(), theme: map.getTheme(), config: map.getCustomThemeConfig() }
  }

  function finishHistoryOnRender(callback) {
    formatRendering = true
    const resumeHistory = !map.command.isPause
    const resumeShortcuts = !map.keyCommand.isPause
    map.command.pause()
    map.keyCommand.pause()
    map.render(() => {
      if (resumeHistory) map.command.recovery()
      if (resumeShortcuts) map.keyCommand.recovery()
      try {
        callback()
      } finally {
        formatRendering = false
        changed()
      }
    })
    changed()
  }

  function updateHistory(index, length) {
    const snapshots = map.command.history
    if (!length) formatHistory = []
    else if (snapshots !== nativeHistory) {
      formatHistory = [...formatHistory.slice(0, history[0] + 1), currentFormat()].slice(-length)
    } else if (index !== history[0]) {
      const target = formatHistory[index]
      const active = currentFormat()
      if (target.layout !== active.layout) map.setLayout(target.layout)
      if (target.theme !== active.theme || target.config !== active.config) {
        map.setThemeConfig(target.config, true)
        map.setTheme(target.theme)
      }
      finishHistoryOnRender(() => {
        snapshots[index] = JSON.stringify(map.getData())
      })
    }
    history = [index, length]
    nativeHistory = snapshots
    updateControls()
  }

  function changeFormat(apply) {
    if (!editable() || isComposing()) return
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    const commandHistory = map.command
    commandHistory.originAddHistory()
    const snapshots = commandHistory.history
    apply()
    finishHistoryOnRender(() => {
      commandHistory.originAddHistory()
      if (commandHistory.history !== snapshots) return
      const index = commandHistory.activeHistoryIndex
      const checkpoint = snapshots[index]
      commandHistory.history = [...snapshots.slice(0, index + 1), checkpoint].slice(-map.opt.maxHistoryCount)
      commandHistory.activeHistoryIndex = commandHistory.history.length - 1
      map.emit('back_forward', commandHistory.activeHistoryIndex, commandHistory.history.length)
    })
  }

  function focusNode(uid, onFocus) {
    if (blocked || isComposing()) return
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    map.execCommand('CLEAR_ACTIVE_NODE')
    map.renderer.goTargetNode(uid, target => {
      activeRow?.removeAttribute('aria-current')
      activeRow = rows.get(uid)
      activeRow?.setAttribute('aria-current', 'true')
      if (map.opt.readonly) {
        previewSelection?.closeHighlight()
        previewSelection = target
        target.highlight()
      }
      updateControls()
      if (inspection === 'note') showNote(target)
      onFocus?.(target)
    })
  }

  function markSelection() {
    activeRow?.removeAttribute('aria-current')
    activeRow = rows.get((previewSelection ?? selectedNode())?.uid)
    activeRow?.setAttribute('aria-current', 'true')
  }

  function searchPattern() {
    const query = search.value.slice(0, search.maxLength).trim()
    return query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : null
  }

  function outlineChanged(next) {
    if (next.size !== entries.size) return true
    const previousEntries = entries.values()
    for (const { node, ancestors } of next.values()) {
      const previous = previousEntries.next().value
      if (previous.node.data.uid !== node.data.uid || previous.node.data.text !== node.data.text ||
        previous.node.data.richText !== node.data.richText ||
        previous.ancestors.at(-1)?.data.uid !== ancestors.at(-1)?.data.uid) return true
    }
    return false
  }

  function drawList() {
    if (navigation.hidden || editingTitle || isComposing()) return
    const query = searchPattern()
    rows = new Map()
    const fragment = document.createDocumentFragment()
    const focus = document.activeElement
    const walk = (node, depth, path) => {
      if (!node) return
      const title = titleOf(node) || '空白节点'
      const uid = node.data.uid
      const children = node.children ?? []
      if (!query || query.test(title)) {
        const row = element('li', 'editor-tree-row')
        row.style.setProperty('--editor-tree-depth', String(Math.min(depth, 8)))
        if (!query) {
          if (children.length) {
            const expanded = !collapsed.has(uid)
            const disclosure = button(`${expanded ? '收起' : '展开'} ${title}`, { glyph: 'chevron', iconOnly: true })
            disclosure.classList.add('editor-tree-disclosure')
            disclosure.dataset.branchId = uid
            disclosure.setAttribute('aria-expanded', String(expanded))
            row.append(disclosure)
          } else row.append(element('span', 'editor-tree-leaf'))
        }
        const control = button(title, { title: `${title} · 双击编辑` })
        control.classList.add('editor-tree-node')
        control.dataset.nodeId = uid
        if (query && path) control.append(element('span', 'editor-node-path', path))
        row.append(control)
        fragment.append(row)
        rows.set(uid, control)
      }
      if (query || !collapsed.has(uid)) {
        const pathTitle = title.length > 44 ? `${title.slice(0, 43)}…` : title
        const nextPath = query ? (path ? `${path} / ${pathTitle}` : pathTitle).slice(-140) : ''
        for (const child of children) walk(child, query ? depth : depth + 1, nextPath)
      }
    }
    walk(root, 0, '')
    list.classList.toggle('editor-search-results', Boolean(query))
    if (query && !rows.size) fragment.append(element('li', 'editor-list-empty', '没有匹配的节点，试试其他关键词。'))
    list.replaceChildren(fragment)
    navSummary.textContent = query ? `${rows.size} 条结果` : `${entries.size} 个节点`
    markSelection()
    if (focus?.dataset.nodeId) rows.get(focus.dataset.nodeId)?.focus({ preventScroll: true })
    if (focus?.dataset.branchId) rows.get(focus.dataset.branchId)?.previousElementSibling?.focus({ preventScroll: true })
    updateControls()
  }

  function replaceNodes(all) {
    if (!editable() || isComposing()) return
    const expression = searchPattern()
    if (!expression) return
    const targetUid = selectedNode()?.uid
    const pattern = new RegExp(expression.source, 'giu')
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    const tree = map.getData()
    let count = 0
    for (const [uid, { node }] of indexNodes(tree)) {
      if ((!all && uid !== targetUid) || node.data.richText) continue
      const text = node.data.text.replace(pattern, () => replacement.value)
      if (text === node.data.text) continue
      if (text.length > 256 * 1024) {
        showNotification('替换后的节点文字超过长度上限。', 'error')
        return
      }
      node.data.text = text
      count += 1
    }
    if (!count) return
    map.command.originAddHistory()
    map.updateData(tree)
    map.command.originAddHistory()
    changed()
    showNotification(`已替换 ${count} 个节点中的文字。`, 'success')
  }

  function editTitle(uid) {
    if (!uid || !editable() || editingTitle || isComposing()) return
    map.renderer.textEdit.hideEditTextBox()
    const liveData = map.renderer.findNodeByUid(uid)?.getData()
    const node = liveData ? { data: liveData } : entries.get(uid)?.node
    const control = rows.get(uid)
    if (!node || !control?.isConnected) return
    if (node.data.richText) {
      focusNode(uid, target => map.renderer.textEdit.show({ node: target }))
      return
    }
    const input = element('input', 'editor-inline-title')
    input.setAttribute('aria-label', '节点标题')
    input.value = titleOf(node)
    input.maxLength = 256 * 1024
    editingTitle = { uid, original: input.value, input }
    input.addEventListener('input', changed)
    input.addEventListener('blur', () => finishTitle())
    input.addEventListener('keydown', event => {
      if (event.isComposing || isComposing()) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        const { uid } = editingTitle
        finishTitle(event.key === 'Enter')
        rows.get(uid)?.focus({ preventScroll: true })
      }
    })
    control.replaceWith(input)
    input.focus()
    input.select()
  }

  function updateTextData(uid, field, value) {
    const tree = map.getData()
    const entry = indexNodes(tree).get(uid)
    if (entry) {
      entry.node.data[field] = value
      map.updateData(tree)
    }
  }

  function finishTitle(commit = true) {
    if (!editingTitle || isComposing()) return
    const { uid, input, original } = editingTitle
    editingTitle = null
    if (commit && input.value !== original && !map.opt.readonly) {
      const active = map.renderer.findNodeByUid(uid)
      if (active) active.setText(input.value)
      else updateTextData(uid, 'text', input.value)
    }
    drawList()
    changed()
  }

  function notePending() {
    return Boolean(noteId && noteText.value !== noteOriginal)
  }

  function commitNote() {
    if (!notePending() || isComposing() || map.opt.readonly) return
    const node = map.renderer.findNodeByUid(noteId)
    noteOriginal = noteText.value
    if (node) node.setNote(noteOriginal)
    else updateTextData(noteId, 'note', noteOriginal)
    changed()
  }

  function showNote(target = previewSelection ?? selectedNode()) {
    if (isComposing()) return
    if (target?.uid !== noteId) commitNote()
    if (target?.uid === noteId && notePending()) return
    noteId = target?.uid
    noteOriginal = (target?.getData('note') ?? '').replace(/\r\n?/g, '\n')
    if (noteText.value !== noteOriginal) noteText.value = noteOriginal
    noteText.disabled = !target
    noteText.readOnly = !editable()
    noteLabel.textContent = target ? titleOf({ data: target.getData() }) || '空白节点' : '选择节点以查看备注'
  }

  function edit(command, ...args) {
    if (!editable() || isComposing()) return
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    if (command === 'BACK') map.command.originAddHistory()
    map.execCommand(command, ...args)
    changed()
  }

  function toggleReadOnly() {
    if (blocked || isComposing() || formatRendering) return
    finishTitle()
    commitNote()
    map.renderer.textEdit.hideEditTextBox()
    previewSelection?.closeHighlight()
    previewSelection = null
    if (map.opt.readonly) {
      if (readOnlyTree) map.updateData(readOnlyTree)
      readOnlyTree = null
      map.setMode('edit')
    } else {
      readOnlyTree = cleanSnapshot(map.getData())
      map.setMode('readonly')
    }
    changed()
  }

  function canRestoreVersion() {
    return state.hasPath && state.connected && editable()
  }

  function updateVersionActions() {
    const pending = readingHistory || writingHistory || blocked
    makeVersion.disabled = pending
    versionList.inert = pending
    for (const restore of versionList.querySelectorAll('[data-restore-version]')) {
      restore.disabled = !canRestoreVersion()
    }
  }

  async function useVersion(id, restore = false) {
    if (readingHistory || writingHistory || blocked || isComposing() || (restore && !canRestoreVersion())) return
    writingHistory = true
    versionStatus.textContent = ''
    updateVersionActions()
    try {
      const result = await runFile(restore ? 'history-restore' : 'history-open', { id })
      if (result?.ok) {
        versions.close()
        if (restore) showNotification('已恢复历史版本。确认内容后，点击「保存」。', 'success')
      } else if (!result?.canceled) {
        versionStatus.textContent = result?.message || (restore ? '无法恢复历史版本。' : '无法打开历史版本。')
      }
    } finally {
      writingHistory = false
      updateVersionActions()
    }
  }

  function drawVersions(versionsData = []) {
    const fragment = document.createDocumentFragment()
    const dates = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
    for (const version of versionsData) {
      const item = element('li')
      const summary = element('div')
      const name = element('strong', '', version.label || '未命名版本')
      const date = new Date(version.createdAt)
      const time = element('time', '', Number.isNaN(date.valueOf()) ? '' : dates.format(date))
      summary.append(name, time)
      const open = button('打开副本', { title: '在新窗口打开完整版本的副本' })
      open.addEventListener('click', () => useVersion(version.id))
      const restore = button('恢复…', { title: '恢复到当前导图' })
      restore.dataset.restoreVersion = ''
      restore.addEventListener('click', () => useVersion(version.id, true))
      const actions = element('span', 'editor-tools')
      actions.append(open, restore)
      item.append(summary, actions)
      fragment.append(item)
    }
    versionList.replaceChildren(fragment)
    versionStatus.textContent = versionsData.length ? '' : '暂无历史版本。可创建一个版本来保留当前内容。'
  }

  async function loadVersions() {
    if (readingHistory) return
    readingHistory = true
    versionStatus.textContent = '正在读取历史版本…'
    updateVersionActions()
    try {
      const result = await runFile('history-list')
      if (result?.ok) drawVersions(result.entries)
      else versionStatus.textContent = result?.message || '无法读取历史版本。'
    } finally {
      readingHistory = false
      updateVersionActions()
    }
  }

  function markFirstNodeTipSeen() {
    firstNodeTipSeen = true
    firstNodeTip.hidden = true
  }

  function completeFirstNodeTip() {
    if (firstNodeTipSeen) return
    markFirstNodeTipSeen()
    void action('dismiss-first-node-tip')
  }

  window.mindmapDesktop.onFirstNodeTipSeen(markFirstNodeTipSeen)
  dismissTip.addEventListener('mousedown', event => {
    event.preventDefault()
    event.stopPropagation()
  })
  dismissTip.addEventListener('click', event => {
    event.stopPropagation()
    completeFirstNodeTip()
  })
  back.addEventListener('click', () => runFile('workbench'))
  saveAs.addEventListener('click', () => runFile('save-as'))
  importFile.addEventListener('click', async () => {
    if (blocked || isComposing()) return
    const result = await runFile('import-replace')
    if (result?.ok) showNotification('已导入到当前画布。确认内容后，点击「保存」。', 'success')
  })
  historyButton.addEventListener('click', () => {
    if (blocked || isComposing()) return
    versions.showModal()
    loadVersions()
  })
  versionForm.addEventListener('submit', async event => {
    event.preventDefault()
    if (readingHistory || writingHistory || blocked || isComposing()) return
    writingHistory = true
    versionStatus.textContent = '正在创建版本…'
    updateVersionActions()
    try {
      const result = await runFile('history-create', { label: versionLabel.value.trim() })
      if (result?.ok) {
        versionLabel.value = ''
        await loadVersions()
      } else versionStatus.textContent = result?.message || '无法创建历史版本。'
    } finally {
      writingHistory = false
      updateVersionActions()
    }
  })
  shortcutsButton.addEventListener('click', () => shortcuts.showModal())
  aboutButton.addEventListener('click', () => { void runFile('about') })
  retry.addEventListener('click', () => saveButton.click())
  recover.addEventListener('click', () => copyButton.click())
  reveal.addEventListener('click', () => { if (outputPath) runFile('reveal-output', { path: outputPath }) })
  dismissNotification.addEventListener('click', () => showNotification())

  undo.addEventListener('click', () => edit('BACK'))
  redo.addEventListener('click', () => edit('FORWARD'))
  child.addEventListener('click', () => {
    if (selection().length) edit('INSERT_CHILD_NODE')
    else edit('INSERT_CHILD_NODE', true, [map.renderer.root])
  })
  sibling.addEventListener('click', () => edit('INSERT_NODE'))
  parent.addEventListener('click', () => edit('INSERT_PARENT_NODE'))
  summary.addEventListener('click', () => edit('ADD_GENERALIZATION'))
  insertImage.addEventListener('click', () => insert.openImage(selection()[0]))
  insertLink.addEventListener('click', () => insert.openLink(selection()[0]))
  insertAttachment.addEventListener('click', () => insert.openAttachment(selection()[0]))
  insertTable.addEventListener('click', () => {
    if (!editable() || isComposing()) return
    commitNote()
    insert.openTable(selection()[0])
  })
  insertFormula.addEventListener('click', () => insert.openFormula(selection()[0]))
  renameNode.addEventListener('click', () => {
    const [node] = selection()
    if (!node || selection().length !== 1 || !editable() || isComposing()) return
    finishTitle()
    commitNote()
    void map.renderer.textEdit.show({ node })
  })
  inspectNode.addEventListener('click', () => {
    if (selection().length !== 1 || !editable() || isComposing()) return
    setInspection('node')
    nodeTab.focus({ preventScroll: true })
  })
  fold.addEventListener('click', () => {
    const node = selectedNode()
    edit('SET_NODE_EXPAND', node, !node.getData('expand'))
  })
  remove.addEventListener('click', () => {
    const nodes = selection().filter(node => !node.isRoot)
    if (nodes.length) edit('REMOVE_NODE', nodes)
  })
  find.addEventListener('click', () => setNavigation(true, true))
  outline.addEventListener('click', () => setNavigation(navigation.hidden))
  note.addEventListener('click', () => {
    setInspection('note')
    if (!noteText.disabled) noteText.focus()
  })
  appearance.addEventListener('click', () => setInspection(inspector.hidden ? lastInspection : null))
  nodeTab.addEventListener('click', () => setInspection('node'))
  formatTab.addEventListener('click', () => setInspection('format'))
  noteTab.addEventListener('click', () => setInspection('note'))
  search.addEventListener('input', drawList)
  search.addEventListener('keydown', event => {
    if (event.isComposing || isComposing()) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (searchPattern()) rows.values().next().value?.click()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      rows.values().next().value?.focus()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (search.value) {
        search.value = ''
        drawList()
      } else {
        setNavigation(false)
        find.focus()
      }
    }
  })
  showReplace.addEventListener('click', () => {
    if (isComposing()) return
    replacePanel.hidden = !replacePanel.hidden
    showReplace.setAttribute('aria-expanded', String(!replacePanel.hidden))
    updateControls()
    if (!replacePanel.hidden) replacement.focus()
  })
  replaceCurrent.addEventListener('click', () => replaceNodes(false))
  replaceAll.addEventListener('click', () => replaceNodes(true))
  list.addEventListener('click', event => {
    const disclosure = event.target.closest('[data-branch-id]')
    if (disclosure) {
      const uid = disclosure.dataset.branchId
      if (collapsed.has(uid)) collapsed.delete(uid)
      else collapsed.add(uid)
      drawList()
      return
    }
    const target = event.target.closest('[data-node-id]')
    if (target) focusNode(target.dataset.nodeId)
  })
  list.addEventListener('dblclick', event => {
    const target = event.target.closest('[data-node-id]')
    editTitle(target?.dataset.nodeId)
  })
  list.addEventListener('keydown', event => {
    const target = event.target.closest('[data-node-id]')
    if (!target || isComposing() || event.isComposing) return
    if (event.key === 'F2') {
      event.preventDefault()
      editTitle(target.dataset.nodeId)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const row = event.key === 'ArrowDown' ? target.parentElement.nextElementSibling : target.parentElement.previousElementSibling
      row?.querySelector('[data-node-id]')?.focus()
    }
  })
  noteText.addEventListener('input', changed)
  noteText.addEventListener('blur', commitNote)
  layout.addEventListener('change', () => changeFormat(() => map.setLayout(layout.value)))
  theme.addEventListener('change', () => changeFormat(() => {
    map.setThemeConfig({}, true)
    map.setTheme(theme.value)
  }))
  for (const [control, name] of [[shape, 'shape'], [textColor, 'color'], [fillColor, 'fillColor']]) {
    control.addEventListener('change', () => {
      if (selection().length === 1) edit('SET_NODE_STYLE', selection()[0], name, control.value)
    })
  }
  bold.addEventListener('click', () => {
    const node = selection()[0]
    if (node) edit('SET_NODE_STYLE', node, 'fontWeight', node.getStyle('fontWeight', false) === 'bold' ? 'normal' : 'bold')
  })
  fit.addEventListener('click', () => {
    resizeCanvas()
    map.render(() => map.view.fit())
  })
  zoomOut.addEventListener('click', () => map.view.narrow())
  zoomIn.addEventListener('click', () => map.view.enlarge())
  readOnly.addEventListener('click', toggleReadOnly)
  miniMap.addEventListener('click', () => { miniMapWanted = !miniMapWanted; updateMiniMap() })
  miniMap.setAttribute('aria-pressed', 'false')
  present.addEventListener('click', startPresentation)
  previousSlide.addEventListener('click', () => map.demonstrate.prev())
  nextSlide.addEventListener('click', () => map.demonstrate.next())
  exitPresentation.addEventListener('click', leavePresentation)
  focusView.addEventListener('click', () => setFocusMode(true))
  exitFocus.addEventListener('click', () => setFocusMode(false))
  document.addEventListener('pointerdown', event => {
    if (pendingMenu && !pendingMenu.wrapper.contains(event.target)) closeMenu()
  })
  document.addEventListener('compositionend', () => queueMicrotask(() => {
    if (editingTitle && document.activeElement !== editingTitle.input) finishTitle()
    if (document.activeElement !== noteText) commitNote()
    updatePanels()
  }))
  document.addEventListener('keydown', event => {
    if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) &&
        (event.target === body || map?.el.contains(event.target))) {
      const node = selection()[0]
      const bounds = node?.group?.node.getBoundingClientRect()
      if (bounds && !map.renderer.textEdit.isShowTextEdit()) openNodeContext(event, node, bounds.left, bounds.bottom)
    }
    if (event.key !== 'Escape' || !focused || event.isComposing || isComposing() || map.renderer.textEdit.isShowTextEdit()) return
    setFocusMode(false)
  })
  window.addEventListener('blur', () => { if (contextNodeId) closeMenu() })
  compact.addEventListener('change', updatePanels)
  for (const control of [bar, toolbar, navigation, inspector, footer, warning, notification, shortcuts, versions, exportDialog]) {
    control.addEventListener('keydown', event => {
      if (control !== footer || event.key !== 'Escape') event.stopPropagation()
    })
  }
  updatePanels()
  updateControls()

  return {
    openExport,
    initialize(instance, { blank = false } = {}) {
      map = instance
      if (blank) {
        void action('first-node-tip').then(result => {
          if (result?.seen) markFirstNodeTipSeen()
          if (result?.ok && !firstNodeTipSeen) firstNodeTip.hidden = false
        })
        map.on('afterExecCommand', () => {
          if (map.renderer.renderTree?.children?.length) completeFirstNodeTip()
        })
      }
      map.el.append(presentation)
      map.on('demonstrate_jump', (index, total) => {
        slide.value = `${index + 1} / ${total}`
        previousSlide.disabled = index === 0
        nextSlide.disabled = index >= total - 1
        if (document.activeElement === document.body) nextSlide.focus({ preventScroll: true })
      })
      map.on('exit_demonstrate', endPresentation)
      map.on('node_active', () => {
        if (contextNodeId && (selection().length !== 1 || selection()[0].uid !== contextNodeId)) closeMenu()
        updateControls()
        markSelection()
        if (inspection === 'note' && !inspector.hidden) showNote()
      })
      map.on('node_contextmenu', openNodeContext)
      map.on('node_mousedown', node => { pointerNode = node })
      map.el.addEventListener('contextmenu', event => {
        const node = pointerNode
        if (!mac || !event.ctrlKey || !editable() || isComposing() || !node?.group?.node.contains(event.target)) return
        const selected = selection()
        if (selected.length !== 1 || selected[0] !== node) {
          map.execCommand('CLEAR_ACTIVE_NODE')
          node.active(event)
        }
        node.isMultipleChoice = false
        openNodeContext(event, node)
      })
      for (const name of ['scale', 'translate', 'mode_change']) {
        map.on(name, () => { if (contextNodeId) closeMenu() })
      }
      map.on('node_note_click', node => setInspection('note', node))
      map.on('node_attachmentClick', (node, event) => {
        if (!event?.isTrusted || blocked) return
        const reference = node.getData('attachmentUrl')
        if (typeof reference === 'string' && reference) void runFile('open-attachment', { reference })
      })
      map.on('mode_change', () => {
        updateControls()
        if (inspection === 'note') showNote()
      })
      map.on('back_forward', updateHistory)
      map.on('scale', value => { scale.value = `${Math.round(value * 100)}%` })
      scale.value = `${Math.round(map.view.scale * 100)}%`
      const resize = new ResizeObserver(resizeCanvas)
      resize.observe(map.el)
    },
    refresh(data, signature) {
      if (signature !== lastDataSignature) {
        root = data.root
        const nextEntries = indexNodes(root)
        const redraw = outlineChanged(nextEntries)
        entries = nextEntries
        for (const uid of collapsed) if (!entries.has(uid)) collapsed.delete(uid)
        lastDataSignature = signature
        for (const [select, value] of [[layout, data.layout], [theme, data.theme.template]]) {
          const previous = select.querySelector('[data-custom]')
          if (previous?.value !== value) previous?.remove()
          if (![...select.options].some(option => option.value === value)) {
            const current = new Option(`当前 · ${value}`, value)
            current.dataset.custom = 'true'
            select.prepend(current)
          }
          select.value = value
        }
        preview(layoutPreview, layoutChoices, data.layout)
        preview(themePreview, themeChoices, data.theme.template)
        themeNotice.hidden = !Object.keys(data.theme.config ?? {}).length
        if (redraw) drawList()
      }
      ready = true
      markSelection()
      if (inspection === 'note' && !inspector.hidden) showNote()
      updateControls()
    },
    updateState(nextState, locked) {
      state = nextState
      blocked = locked
      if (locked) closeMenu()
      for (const control of [bar, toolbar, navigation, inspector, footer, warning, notification]) control.inert = locked
      for (const modal of insert.dialogs) modal.inert = locked
      saveButton.disabled = !state.ready || !state.connected || state.saving || locked || formatRendering
      saveAs.disabled = saveButton.disabled
      copyButton.hidden = !state.ready
      copyButton.disabled = !state.ready || state.saving || locked
      exportButton.disabled = !state.ready || locked
      importFile.disabled = !state.ready || !state.connected || !state.hasPath || !editable()
      historyButton.disabled = !state.ready || !state.hasPath || locked
      formatNotice.hidden = !state.modifiedFormat

      let message
      let tone = 'idle'
      if (!state.ready) message = status.textContent || '正在打开…'
      else if (!state.connected) {
        message = '连接已断开'
        tone = 'warning'
      } else if (state.saving) {
        message = '正在保存…'
        tone = 'busy'
      } else if (state.saveError) {
        message = '保存失败'
        tone = 'error'
      } else if (state.reviewPending) {
        message = 'Codex 的修改待确认'
        tone = 'warning'
      } else if (!state.hasPath) {
        message = '尚未保存'
        tone = 'warning'
      } else if (state.dirty) {
        message = '有未保存的修改'
        tone = 'warning'
      } else {
        message = '已保存'
        tone = 'success'
      }
      if (status.textContent !== message) status.textContent = message
      statusRow.dataset.tone = tone
      status.title = state.saveError?.message || (state.reviewPending ? '请在画布上检查这些修改，确认后再手动保存。' : state.saveNotice || message)
      status.setAttribute('aria-busy', String(state.saving))
      const disconnected = state.ready && !state.connected
      const problem = disconnected || state.saveError
      warning.hidden = !problem
      warning.dataset.tone = disconnected ? 'warning' : 'error'
      const detail = disconnected ? '连接已断开。你仍可保存当前导图的副本。' : state.saveError?.message ?? ''
      if (warningMessage.textContent !== detail) warningMessage.textContent = detail
      retry.hidden = disconnected
      retry.disabled = saveButton.disabled
      recover.disabled = copyButton.disabled
      updateControls()
    },
    focusSearch() {
      if (ready) setNavigation(true, true)
    },
    settleEdits() {
      finishTitle()
      commitNote()
    },
    editingTitle() {
      return Boolean(editingTitle)
    },
    hasPendingEdits() {
      return notePending() || Boolean(editingTitle && editingTitle.input.value !== editingTitle.original)
    },
    documentSnapshot(data) {
      return { ...data, root: readOnlyTree ?? presentationTree ?? cleanSnapshot(data.root) }
    },
    isPresenting() {
      return Boolean(presentationTree)
    },
    isChangingFormat() {
      return formatRendering
    },
    leavePresentation,
    showNotification
  }
}
