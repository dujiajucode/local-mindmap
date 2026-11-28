const api = window.mindmapWorkbench
const workbenchStatus = document.querySelector('#status')
const openButton = document.querySelector('.quick-actions [data-action="open"]')
const recentFiles = document.querySelector('#recent-files')
const recentPanel = document.querySelector('#recent-panel')
const columns = document.querySelector('#recent-columns')
const searchLabel = document.querySelector('#recent-search-label')
const search = document.querySelector('#recent-search')
const loading = document.querySelector('#loading-recents')
const empty = document.querySelector('#empty-recents')
const noMatches = document.querySelector('#no-matches')
const recentError = document.querySelector('#recent-error')
const manageRecents = document.querySelector('#manage-recents')
const manageRecentsMenu = document.querySelector('#manage-recents-menu')
const clearRecentsDialog = document.querySelector('#clear-recents')
const clearRecentsForm = document.querySelector('#clear-recents-form')
const clearRecentsStatus = document.querySelector('#clear-recents-status')
const templateDialog = document.querySelector('#templates')
const templateOptions = document.querySelector('#template-options')
const templateRoot = document.querySelector('#template-root')
const templateBranches = document.querySelector('#template-branches')
const templateStatus = document.querySelector('#template-status')
const preferencesDialog = document.querySelector('#preferences')
const preferencesForm = document.querySelector('#preferences-form')
const preferenceTabList = preferencesForm.querySelector('.preference-tabs')
const preferenceTabs = [...preferenceTabList.querySelectorAll('[role="tab"]')]
const preferencesBody = preferencesForm.querySelector('.preferences-body')
const appearance = document.querySelector('#appearance')
const autoSave = document.querySelector('#auto-save')
const preferencesStatus = document.querySelector('#preferences-status')
const preferencesConnectStatus = document.querySelector('#preferences-connect-status')
const preferenceDefaults = { appearance: 'system', autoSave: false }
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const monthDay = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
const fullDateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' })
const sizeNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const sizeUnits = ['字节', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
const mac = /Mac/i.test(navigator.userAgentData?.platform ?? navigator.platform)
const fileBrowser = mac ? '访达' : '文件夹'
const messages = {
  new: ['正在新建导图…', '无法新建导图，请重试。'],
  open: ['正在打开导图…', '无法打开导图，请重新选择文件。'],
  recent: ['正在打开导图…', '无法打开最近文件。'],
  about: ['', '无法打开关于窗口，请重试。'],
  import: ['正在导入 Markdown…', '无法导入 Markdown。'],
  connect: ['正在准备 Codex 配置…', '无法获取 Codex 配置，请重试。'],
  'reveal-recent': [`正在${fileBrowser}中定位文件…`, `无法在${fileBrowser}中显示该文件。`],
  'remove-recent': ['正在更新最近文件…', '无法从最近文件移除。', '已从最近文件移除。'],
  'clear-recents': ['正在清除最近记录…', '无法清除最近记录。', '已清除最近记录。'],
  preferences: ['正在读取偏好设置…', '无法读取偏好设置。'],
  'set-preferences': ['正在保存偏好设置…', '无法保存偏好设置。']
}
const templates = [
  { id: 'blank', name: '空白导图', description: '从中心主题开始', root: '中心主题', branches: [] },
  {
    id: 'blank-rich', name: '含公式的空白导图', description: '支持 LaTeX 公式和富文本',
    root: '中心主题', branches: []
  },
  {
    id: 'project', name: '项目计划', description: '整理目标、分工与里程碑', root: '项目计划',
    branches: ['目标', '里程碑', '分工', '风险']
  },
  {
    id: 'meeting', name: '会议纪要', description: '记录讨论、决定与后续行动', root: '会议纪要',
    branches: ['议题', '讨论要点', '已定事项', '行动项']
  },
  {
    id: 'study', name: '学习笔记', description: '整理概念，安排练习和复习', root: '学习笔记',
    branches: ['学习目标', '核心概念', '练习', '复习']
  }
]

let pending = false
let recents = []
let recentState = 'loading'
let recentsRevision = 0
let expandedMenu = null
let currentPreferences = null

function setStatus(target, message = '', error = false) {
  target.textContent = message
  target.toggleAttribute('data-error', error)
}

function setPending(value) {
  pending = value
  for (const control of document.querySelectorAll('[data-action], [data-close-dialog], [data-reset-preferences], button[type="submit"]')) {
    if (value) control.setAttribute('aria-disabled', 'true')
    else control.removeAttribute('aria-disabled')
  }
}

async function invoke(action, args, target = workbenchStatus) {
  if (!api || pending) return { ok: false, canceled: true }
  const [busy, fallback, success] = messages[action]
  setPending(true)
  setStatus(target, busy)
  try {
    const result = await api.action(action, args)
    if (result?.ok) setStatus(target, success)
    else if (result?.canceled) setStatus(target)
    else setStatus(target, typeof result?.message === 'string' ? result.message : fallback, true)
    return result ?? { ok: false }
  } catch {
    setStatus(target, fallback, true)
    return { ok: false }
  } finally {
    setPending(false)
  }
}

function shortestFolder(file, peers) {
  for (let size = 1; size < file.parts.length; size += 1) {
    const suffix = file.parts.slice(-size).join(file.separator)
    if (!peers.some(peer => peer !== file && peer.parts.slice(-size).join(peer.separator) === suffix)) {
      return `…${file.separator}${suffix}`
    }
  }
  return file.folder
}

function setRecents(items) {
  if (!Array.isArray(items)) return false
  const entries = new Map()
  const groups = new Map()
  for (const item of items) {
    if (typeof item?.path !== 'string' || !item.path || entries.has(item.path)) continue
    const { path, openedAt, modifiedAt, size } = item
    const separator = path.includes('/') ? '/' : '\\'
    const split = path.lastIndexOf(separator)
    const name = typeof item.name === 'string' && item.name ? item.name : path.slice(split + 1)
    const folder = path.slice(0, split) || separator
    const file = { path, name, openedAt, modifiedAt, size, separator, folder, parts: folder.split(separator).filter(Boolean) }
    const key = name.normalize('NFC').toLocaleLowerCase()
    if (!groups.has(key)) groups.set(key, [])
    const peers = groups.get(key)
    peers.push(file)
    entries.set(path, { file, peers })
  }
  recents = [...entries.values()].map(({ file, peers }) => ({ ...file, location: shortestFolder(file, peers) }))
  recentState = 'ready'
  recentsRevision += 1
  renderRecents()
  return true
}

function displayDate(value) {
  const date = new Date(value ?? Number.NaN)
  return Number.isNaN(date.valueOf()) ? null : date
}

function dateLabel(date) {
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return `今天 ${clock.format(date)}`
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${clock.format(date)}`
  return (date.getFullYear() === now.getFullYear() ? monthDay : fullDate).format(date)
}

function fileSizeLabel(bytes) {
  let amount = bytes
  let unit = 0
  while (amount >= 1024 && unit < sizeUnits.length - 1) {
    amount /= 1024
    unit += 1
  }
  return `${sizeNumber.format(amount)} ${sizeUnits[unit]}`
}

function closeMenu(returnFocus = false) {
  if (!expandedMenu) return
  const { trigger, menu } = expandedMenu
  expandedMenu = null
  trigger.setAttribute('aria-expanded', 'false')
  menu.hidden = true
  if (returnFocus) trigger.focus()
}

function toggleMenu(trigger, menu) {
  if (pending) return
  const sameMenu = expandedMenu?.trigger === trigger
  closeMenu()
  if (sameMenu) return
  menu.hidden = false
  menu.classList.remove('opens-up')
  if (menu.getBoundingClientRect().bottom > window.innerHeight - 12 &&
      trigger.getBoundingClientRect().top > menu.offsetHeight + 12) menu.classList.add('opens-up')
  trigger.setAttribute('aria-expanded', 'true')
  expandedMenu = { trigger, menu }
}

function makeRecentFile({ path, name, openedAt, modifiedAt, size, location }, index) {
  const row = document.createElement('li')
  row.className = 'recent-row'
  row.dataset.path = path
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'recent-file'
  button.dataset.action = 'recent'
  button.title = path
  button.addEventListener('click', () => invoke('recent', { path }))

  const label = document.createElement('span')
  label.className = 'recent-label'
  const icon = document.createElement('img')
  icon.className = 'file-mark'
  icon.alt = ''
  icon.width = 38
  icon.height = 42
  icon.src = '../public/sizhi-smm-file.svg'
  const detail = document.createElement('span')
  detail.className = 'recent-detail'
  const filename = document.createElement('span')
  filename.className = 'recent-name'
  filename.textContent = name
  const folder = document.createElement('span')
  folder.className = 'recent-location'
  folder.textContent = location
  detail.append(filename, folder)
  label.append(icon, detail)
  button.append(label)

  const opened = displayDate(openedAt)
  const modified = displayDate(modifiedAt)
  const date = modified ?? opened
  if (date) {
    const time = document.createElement('time')
    time.className = 'recent-time'
    time.dateTime = date.toISOString()
    time.title = [
      modified && `修改时间 ${fullDateTime.format(modified)}`,
      opened && `最近使用 ${fullDateTime.format(opened)}`
    ].filter(Boolean).join('\n')
    time.textContent = modified ? dateLabel(date) : `最近使用 ${dateLabel(date)}`
    button.append(time)
  }

  const actions = document.createElement('div')
  actions.className = 'recent-actions'
  const more = document.createElement('button')
  more.type = 'button'
  more.className = 'recent-more'
  more.dataset.action = 'recent-options'
  more.title = '文件操作'
  more.setAttribute('aria-label', `“${name}”的文件操作，${location}`)
  more.setAttribute('aria-expanded', 'false')
  const dots = document.createElement('span')
  dots.className = 'icon icon-more'
  dots.setAttribute('aria-hidden', 'true')
  more.append(dots)
  const menu = document.createElement('div')
  menu.className = 'recent-menu'
  menu.id = `recent-options-${index}`
  menu.hidden = true
  more.setAttribute('aria-controls', menu.id)
  more.addEventListener('click', () => toggleMenu(more, menu))
  const metadata = document.createElement('p')
  metadata.className = 'recent-file-size'
  if (Number.isSafeInteger(size) && size >= 0) {
    metadata.textContent = `文件大小 ${fileSizeLabel(size)}`
    metadata.title = `${sizeNumber.format(size)} 字节`
  } else metadata.textContent = '文件大小未知'
  menu.append(metadata)
  for (const [action, label] of [
    ['reveal-recent', `在${fileBrowser}中显示`],
    ['remove-recent', '从最近文件移除']
  ]) {
    const option = document.createElement('button')
    option.type = 'button'
    option.dataset.action = action
    option.textContent = label
    option.addEventListener('click', () => {
      if (pending) return
      closeMenu(true)
      void invoke(action, { path })
    })
    menu.append(option)
  }
  actions.append(more, menu)
  row.append(button, actions)
  return row
}

function renderRecents() {
  const active = document.activeElement
  const previousRow = active?.closest('.recent-row')
  const previousIndex = [...recentFiles.children].indexOf(previousRow)
  const managing = manageRecents.contains(active)
  if (!recents.length || !manageRecents.contains(expandedMenu?.trigger)) closeMenu()
  const query = search.value.trim().normalize('NFC').toLocaleLowerCase()
  const matches = query
    ? recents.filter(file => `${file.name}\n${file.path}`.normalize('NFC').toLocaleLowerCase().includes(query))
    : recents
  const rows = matches.map(makeRecentFile)
  if (!recents.length) search.value = ''
  searchLabel.hidden = recents.length === 0
  manageRecents.hidden = recents.length === 0
  columns.hidden = rows.length === 0
  loading.hidden = recentState !== 'loading'
  recentPanel.setAttribute('aria-busy', String(recentState === 'loading'))
  recentError.hidden = recentState !== 'error'
  empty.hidden = recentState !== 'ready' || recents.length > 0
  noMatches.hidden = recentState !== 'ready' || recents.length === 0 || rows.length > 0
  recentFiles.replaceChildren(...rows)
  setPending(pending)
  if (previousRow) {
    const sameRow = rows.find(row => row.dataset.path === previousRow.dataset.path)
    const restore = sameRow?.querySelector(active.closest('.recent-actions') ? '.recent-more' : '.recent-file')
    const nearest = rows[Math.min(previousIndex, rows.length - 1)]?.querySelector('.recent-file')
    const target = restore ?? nearest ?? (recents.length > 0 ? search : empty.querySelector('button'))
    target?.focus()
  } else if (managing && !recents.length) openButton.focus()
}

async function loadRecents() {
  if (!api) return
  const revision = recentsRevision
  recentState = 'loading'
  renderRecents()
  try {
    const items = await api.action('list')
    if (revision !== recentsRevision || setRecents(items)) return
  } catch {
    if (revision !== recentsRevision) return
  }
  recentState = 'error'
  renderRecents()
}

function confirmClearRecents() {
  if (!recents.length) return
  closeMenu(true)
  setStatus(workbenchStatus)
  setStatus(clearRecentsStatus)
  clearRecentsDialog.showModal()
}

function previewTemplate(template) {
  templateRoot.textContent = template.root
  templateBranches.replaceChildren(...template.branches.map(text => {
    const node = document.createElement('li')
    node.textContent = text
    return node
  }))
  templateBranches.hidden = template.branches.length === 0
}

function buildTemplateOptions() {
  for (const template of templates) {
    const label = document.createElement('label')
    label.className = 'template-option'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'template'
    radio.value = template.id
    radio.addEventListener('change', () => previewTemplate(template))
    const name = document.createElement('span')
    name.className = 'template-name'
    name.textContent = template.name
    const description = document.createElement('span')
    description.className = 'template-description'
    description.textContent = template.description
    label.append(radio, name, description)
    templateOptions.append(label)
  }
}

function openTemplates() {
  closeMenu()
  const choice = templateOptions.querySelector('[value="project"]')
  choice.checked = true
  previewTemplate(templates.find(template => template.id === choice.value))
  setStatus(workbenchStatus)
  setStatus(templateStatus)
  templateDialog.showModal()
  choice.focus()
}

function applyPreferences(preferences) {
  if (!['system', 'light', 'dark'].includes(preferences?.appearance) || typeof preferences.autoSave !== 'boolean') return
  currentPreferences = preferences
  document.documentElement.dataset.appearance = preferences.appearance
}

function selectPreferenceTab(selected) {
  for (const tab of preferenceTabs) {
    const active = tab === selected
    tab.tabIndex = active ? 0 : -1
    tab.setAttribute('aria-selected', String(active))
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active
  }
  preferencesBody.scrollTop = 0
}

async function openPreferences() {
  if (!currentPreferences) {
    const result = await invoke('preferences')
    if (!result.ok) return
    applyPreferences(result.preferences)
  }
  if (!currentPreferences) {
    setStatus(workbenchStatus, messages.preferences[1], true)
    return
  }
  closeMenu()
  appearance.value = currentPreferences.appearance
  autoSave.checked = currentPreferences.autoSave
  setStatus(workbenchStatus)
  setStatus(preferencesStatus)
  setStatus(preferencesConnectStatus)
  selectPreferenceTab(preferenceTabs[0])
  preferencesDialog.showModal()
  preferenceTabs[0].focus()
}

search.addEventListener('input', renderRecents)
search.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing || pending) return
  recentFiles.querySelector('.recent-file')?.click()
})
document.addEventListener('focusin', event => {
  if (expandedMenu && !expandedMenu.trigger.parentElement.contains(event.target)) closeMenu()
})
document.addEventListener('click', event => {
  if (expandedMenu && !expandedMenu.trigger.parentElement.contains(event.target)) closeMenu()
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && expandedMenu) {
    event.preventDefault()
    closeMenu(true)
  }
})
for (const button of document.querySelectorAll('[data-close-dialog]')) {
  button.addEventListener('click', () => {
    if (!pending) button.closest('dialog').close()
  })
}
for (const dialog of [templateDialog, preferencesDialog, clearRecentsDialog]) {
  dialog.addEventListener('cancel', event => {
    if (pending) event.preventDefault()
  })
}
clearRecentsForm.addEventListener('submit', async event => {
  event.preventDefault()
  const result = await invoke('clear-recents', undefined, clearRecentsStatus)
  if (!result.ok) return
  clearRecentsDialog.close()
  openButton.focus()
  setStatus(workbenchStatus, messages['clear-recents'][2])
  if (recents.length) void loadRecents()
})
document.querySelector('#template-form').addEventListener('submit', async event => {
  event.preventDefault()
  const choice = templateOptions.querySelector('input:checked')
  if (!choice) return
  const result = await invoke('new', { template: choice.value }, templateStatus)
  if (result.ok) templateDialog.close()
})
for (const tab of preferenceTabs) tab.addEventListener('click', () => selectPreferenceTab(tab))
preferenceTabList.addEventListener('keydown', event => {
  let index = preferenceTabs.indexOf(event.target)
  if (index < 0 || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
  const count = preferenceTabs.length
  switch (event.key) {
    case 'ArrowLeft': index = (index + count - 1) % count; break
    case 'ArrowRight': index = (index + 1) % count; break
    case 'Home': index = 0; break
    case 'End': index = count - 1; break
    default: return
  }
  event.preventDefault()
  const tab = preferenceTabs[index]
  selectPreferenceTab(tab)
  tab.focus()
})
if (!mac) {
  for (const key of preferencesBody.querySelectorAll('[data-alternate-shortcut]')) {
    key.textContent = key.dataset.alternateShortcut
  }
}
for (const button of preferencesForm.querySelectorAll('[data-reset-preferences]')) {
  button.addEventListener('click', () => {
    if (pending) return
    if (button.dataset.resetPreferences === 'general') appearance.value = preferenceDefaults.appearance
    else autoSave.checked = preferenceDefaults.autoSave
    setStatus(preferencesStatus, '已恢复默认设置，点击「保存设置」后生效。')
  })
}
preferencesForm.addEventListener('input', () => {
  if (!pending) setStatus(preferencesStatus)
})
preferencesForm.addEventListener('submit', async event => {
  event.preventDefault()
  const result = await invoke('set-preferences', { appearance: appearance.value, autoSave: autoSave.checked }, preferencesStatus)
  if (result.ok) {
    applyPreferences(result.preferences)
    preferencesDialog.close()
  }
})

if (api) {
  buildTemplateOptions()
  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('click', () => {
      if (pending) return
      const action = button.dataset.action
      if (action === 'templates') openTemplates()
      else if (action === 'preferences') void openPreferences()
      else if (action === 'connect-from-preferences') void invoke('connect', undefined, preferencesConnectStatus)
      else if (action === 'reload-recents') void loadRecents()
      else if (action === 'manage-recents') toggleMenu(button, manageRecentsMenu)
      else if (action === 'confirm-clear-recents') confirmClearRecents()
      else if (action === 'clear-search') {
        search.value = ''
        renderRecents()
        search.focus()
      } else if (action === 'new') void invoke('new', { template: 'blank' })
      else void invoke(action)
    })
  }
  api.onRecents(setRecents)
  api.onPreferences?.(applyPreferences)
  void Promise.resolve().then(() => api.action('preferences')).then(result => {
    if (!currentPreferences && result?.ok) applyPreferences(result.preferences)
  }).catch(() => {})
  void loadRecents()
} else {
  recentState = 'unavailable'
  setPending(true)
  renderRecents()
  setStatus(workbenchStatus, '首页暂时不可用，请重新打开思枝。', true)
}
