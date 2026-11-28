const { readFile, readdir, realpath, stat } = require('node:fs/promises')
const { createRequire } = require('node:module')
const { basename, dirname, join } = require('node:path')

const noticeName = /^(licen[sc]es?|notice|copying|copyright|ofl)(?:$|[-_.])/i
const compareName = (left, right) => left.name.localeCompare(right.name, 'en') || left.version.localeCompare(right.version, 'en')
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))
const noFile = error => {
  if (error.code !== 'ENOENT') throw error
  return null
}

async function noticeFile(path, format = 'text') {
  const info = await stat(path).catch(noFile)
  return info?.isFile() ? { name: basename(path), path, format } : null
}

async function nodeRuntimeItem(runtimeExecutable) {
  if (!runtimeExecutable) return null
  const executable = await realpath(runtimeExecutable).catch(noFile)
  if (!executable) return null
  const runtimeRoot = dirname(dirname(executable))
  const license = await noticeFile(join(runtimeRoot, 'LICENSE'))
  if (!license) return null
  const version = await readFile(join(runtimeRoot, 'version'), 'utf8').catch(noFile)
  return { name: 'Node.js', version: version?.trim() ?? '', license: 'MIT 及随附组件许可证', files: [license] }
}

async function engineItems({ projectRoot, electronRoot, electronVersion, chromiumVersion, runtimeExecutable }) {
  const items = []
  if (electronRoot) {
    const electron = await noticeFile(join(electronRoot, 'Electron-LICENSE.txt'))
      ?? await noticeFile(join(electronRoot, 'LICENSE'))
    const chromium = await noticeFile(join(electronRoot, 'Chromium-LICENSES.html'), 'chromium')
      ?? await noticeFile(join(electronRoot, 'LICENSES.chromium.html'), 'chromium')
    if (electron) items.push({ name: 'Electron', version: electronVersion ?? '', license: 'MIT', files: [electron] })
    if (chromium) {
      const chromiumLicense = await noticeFile(join(projectRoot, 'licenses', 'chromium-bsd-3-clause.txt'))
      items.push({
        name: 'Chromium',
        version: chromiumVersion ?? '',
        license: 'BSD-3-Clause 及随附组件许可证',
        files: [chromiumLicense, chromium].filter(Boolean)
      })
    }
  }
  const runtime = await nodeRuntimeItem(runtimeExecutable)
  if (runtime) items.push(runtime)
  return items
}

async function npmItems(projectRoot) {
  const lock = await readJson(join(projectRoot, 'package-lock.json'))
  const installed = Object.entries(lock.packages).filter(([path, info]) => path.startsWith('node_modules/') && !info.dev)
  const copies = await Promise.all(installed.map(async ([path, info]) => {
    const directory = join(projectRoot, path)
    const manifest = await readJson(join(directory, 'package.json')).catch(error => {
      if (info.optional) return noFile(error)
      throw error
    })
    if (!manifest) return null
    if (manifest.version !== info.version) throw new Error(`依赖版本与锁文件不符：${manifest.name}`)
    const entries = await readdir(directory, { withFileTypes: true })
    const files = entries.filter(entry => entry.isFile() && noticeName.test(entry.name))
      .map(entry => ({ name: entry.name, path: join(directory, entry.name), format: 'text' }))
    if (!files.length && manifest.name === 'saxes') {
      const fallback = await noticeFile(join(projectRoot, 'scripts', 'licenses', `saxes-${info.version}.txt`))
      if (fallback) files.push(fallback)
    }
    if (!files.length) throw new Error(`缺少依赖许可证：${manifest.name} ${manifest.version}`)
    files.sort((left, right) => left.name.localeCompare(right.name, 'en'))
    return { name: manifest.name, version: manifest.version, license: manifest.license, files }
  }))
  const unique = new Map()
  for (const item of copies) {
    if (item) unique.set(`${item.name}@${item.version}`, item)
  }
  return [...unique.values()].sort(compareName)
}

async function editorItems(projectRoot) {
  const vendorRoot = join(projectRoot, 'vendor')
  const { commit } = await readJson(join(vendorRoot, 'assets.json'))
  const license = await noticeFile(join(vendorRoot, 'LICENSE'))
  if (!license) throw new Error('缺少 SimpleMindMap 许可证。')
  const { editorVersion, packages } = await readJson(join(projectRoot, 'licenses', `${commit}.json`))
  return [{
    name: 'SimpleMindMap',
    version: `${editorVersion} · ${commit.slice(0, 7)}`,
    license: 'MIT',
    files: [license]
  }, ...packages.sort(compareName).map(item => {
    const declaration = item.files.find(file => file.name === '上游许可声明')
    if (!declaration) return item
    return {
      ...item,
      note: '该版本的许可类型来自上游声明。可查阅的发布资料未附完整许可条文。',
      source: declaration.text.split('\n')[1]
    }
  })]
}

async function loadProjectLicense(projectRoot) {
  const [manifest, text] = await Promise.all([
    readJson(join(projectRoot, 'package.json')),
    readFile(join(projectRoot, 'LICENSE'), 'utf8')
  ])
  return {
    name: manifest.productName,
    license: manifest.license,
    copyright: text.match(/^Copyright \(c\) (.*)$/m)?.[1] ?? manifest.author,
    text
  }
}

async function loadSoftwareLicenses(options) {
  const { projectRoot } = options
  const [project, engines, editor, npm] = await Promise.all([
    loadProjectLicense(projectRoot),
    engineItems(options),
    editorItems(projectRoot),
    npmItems(projectRoot)
  ])
  return {
    project,
    groups: [
      { name: '桌面运行时', items: engines },
      { name: '预构建编辑器及上游依赖', items: editor },
      { name: '思枝运行依赖', items: npm }
    ].filter(group => group.items.length)
  }
}

async function readSoftwareLicense(projectRoot, file) {
  const text = file.text ?? await readFile(file.path, 'utf8')
  if (file.format !== 'chromium') return text
  const { JSDOM } = createRequire(join(projectRoot, 'package.json'))('jsdom')
  const { window } = new JSDOM(text)
  try {
    const sections = [...window.document.querySelectorAll('.product')].map(product => [
      product.querySelector('.title')?.textContent.trim(),
      product.querySelector('.homepage a')?.getAttribute('href'),
      product.querySelector('.license')?.textContent.trim()
    ].filter(Boolean).join('\n\n'))
    if (!sections.length) return window.document.body.textContent
    return [
      'Chromium Credits',
      window.document.querySelector('.open-sourced')?.textContent.trim().replace(/\s+/g, ' '),
      ...sections
    ].filter(Boolean).join('\n\n' + '─'.repeat(64) + '\n\n')
  } finally {
    window.close()
  }
}

module.exports = { loadProjectLicense, loadSoftwareLicenses, readSoftwareLicense }
