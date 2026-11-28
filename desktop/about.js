const api = window.mindmapAbout
const overview = document.querySelector('#overview')
const navigation = document.querySelector('#license-navigation')
const catalog = document.querySelector('#third-party')
const detail = document.querySelector('#license-detail')
const productWordmark = document.querySelector('#product-name img')
const version = document.querySelector('#app-version')
const buildDate = document.querySelector('#build-date')
const copyright = document.querySelector('#copyright')
const projectButton = document.querySelector('[data-view="project-license"]')
const catalogButton = document.querySelector('[data-view="third-party"]')
const backButton = document.querySelector('#back-button')
const search = document.querySelector('#license-search')
const groupsList = document.querySelector('#license-groups')
const catalogStatus = document.querySelector('#catalog-status')
const retryCatalog = document.querySelector('#retry-catalog')
const detailTitle = document.querySelector('#detail-title')
const detailDescription = document.querySelector('#detail-description')
const detailNote = document.querySelector('#detail-note')
const detailStatus = document.querySelector('#detail-status')
const retryDetail = document.querySelector('#retry-detail')
const licenseText = document.querySelector('#license-text')
let view = overview
let groups
let activeNotice

function setText(target, value = '') {
  target.textContent = value
  target.hidden = !value
}

function show(section, focusTarget) {
  for (const panel of [overview, catalog, detail]) panel.hidden = panel !== section
  navigation.hidden = section === overview
  view = section
  focusTarget?.focus({ preventScroll: true })
}

function goBack() {
  if (view === detail) {
    show(activeNotice.returnView, activeNotice.trigger)
    activeNotice = undefined
  } else if (view === catalog) show(overview, catalogButton)
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function renderCatalog() {
  const query = search.value.trim().toLowerCase()
  const sections = []
  for (const [groupIndex, group] of groups.entries()) {
    const section = element('section', 'license-group')
    section.append(element('h2', '', group.name))
    for (const [itemIndex, item] of group.items.entries()) {
      const metadata = [item.version, item.license].filter(Boolean).join(' · ')
      if (!`${item.name} ${metadata}`.toLowerCase().includes(query)) continue
      const entry = element('div', 'license-item')
      const labels = element('div')
      labels.append(element('h3', '', item.name), element('p', 'license-meta', metadata))
      const files = element('div', 'license-files')
      for (const [fileIndex, filename] of item.files.entries()) {
        const control = element('button', 'license-file', filename)
        control.type = 'button'
        control.setAttribute('aria-label', `查看 ${item.name} 的 ${filename}`)
        control.addEventListener('click', () => {
          openNotice({
            title: item.name, description: [metadata, filename].filter(Boolean).join(' · '),
            note: item.note, returnView: catalog, trigger: control,
            read: () => api.read(groupIndex, itemIndex, fileIndex)
          })
        })
        files.append(control)
      }
      entry.append(labels, files)
      section.append(entry)
    }
    if (section.childElementCount > 1) sections.push(section)
  }
  groupsList.replaceChildren(...sections)
  groupsList.scrollTop = 0
  setText(catalogStatus, sections.length ? '' : '没有找到匹配的组件。')
}

async function loadCatalog() {
  retryCatalog.hidden = true
  setText(catalogStatus, '正在读取开源许可…')
  try {
    const result = await api.list()
    if (!result.ok) throw new Error()
    groups = result.groups
    retryCatalog.hidden = true
    renderCatalog()
  } catch {
    setText(catalogStatus, '无法读取开源许可。')
    retryCatalog.hidden = false
  }
}

async function loadNotice(notice) {
  retryDetail.hidden = true
  setText(licenseText)
  setText(detailStatus, '正在读取许可证…')
  try {
    const result = await notice.read()
    if (!result.ok) throw new Error()
    if (activeNotice !== notice) return
    setText(detailStatus)
    setText(licenseText, result.text)
    licenseText.scrollTop = 0
  } catch {
    if (activeNotice !== notice) return
    setText(detailStatus, '无法读取许可证。')
    retryDetail.hidden = false
  }
}

function openNotice(notice) {
  activeNotice = notice
  setText(detailTitle, notice.title)
  setText(detailDescription, notice.description)
  setText(detailNote, notice.note)
  show(detail, backButton)
  void loadNotice(notice)
}

projectButton.addEventListener('click', () => {
  openNotice({
    title: `${productWordmark.alt} · 软件许可证`, description: projectButton.dataset.license,
    returnView: overview, trigger: projectButton, read: () => api.projectLicense()
  })
})
catalogButton.addEventListener('click', () => {
  show(catalog, search)
  if (!groups) void loadCatalog()
})
search.addEventListener('input', () => { if (groups) renderCatalog() })
retryCatalog.addEventListener('click', () => { void loadCatalog() })
retryDetail.addEventListener('click', () => { if (activeNotice) void loadNotice(activeNotice) })
backButton.addEventListener('click', goBack)
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  event.preventDefault()
  if (view === overview) void api.close()
  else goBack()
})

void api.info().then(info => {
  if (!info.ok) return
  productWordmark.alt = info.name
  setText(version, `版本 ${info.version}`)
  const date = new Date(info.buildDate)
  if (!Number.isNaN(date.getTime())) {
    setText(buildDate, `构建于 ${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' }).format(date)}`)
  }
  if (info.copyright) setText(copyright, `© ${info.copyright}`)
  if (info.license) {
    projectButton.dataset.license = info.license
    projectButton.textContent = `软件许可证（${info.license}）`
  }
}).catch(() => {})
