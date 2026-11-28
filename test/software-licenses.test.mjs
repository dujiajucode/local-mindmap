import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadProjectLicense, loadSoftwareLicenses, readSoftwareLicense } from '../lib/software-licenses.cjs'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))

test('the printed project license and package metadata agree', async () => {
  const [license, lock] = await Promise.all([
    loadProjectLicense(projectRoot),
    readFile(join(projectRoot, 'package-lock.json'), 'utf8').then(JSON.parse)
  ])
  assert.equal(license.name, '思枝')
  assert.equal(license.license, 'MIT')
  assert.equal(lock.packages[''].license, license.license)
  assert.match(license.copyright, /@dujiajucode$/)
  assert.match(license.text, /^MIT License\n/)
  assert.match(license.text, /Permission is hereby granted, free of charge/)
})

test('credits expose the production lockfile and the pinned editor licenses', async context => {
  try {
    await access(join(projectRoot, 'vendor', 'assets.json'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return context.skip('run npm run setup to prepare the editor assets')
  }
  const catalog = await loadSoftwareLicenses({
    projectRoot,
    electronRoot: join(projectRoot, 'node_modules', 'electron', 'dist')
  })
  const editor = catalog.groups.find(group => group.name === '预构建编辑器及上游依赖')
  const production = catalog.groups.find(group => group.name === '思枝运行依赖')
  assert.match(await readSoftwareLicense(projectRoot, editor.items[0].files[0]), /The MindMap Team/)
  const { packages } = JSON.parse(await readFile(join(projectRoot, 'package-lock.json'), 'utf8'))
  const productionVersions = Object.entries(packages)
    .filter(([path, info]) => path && !info.dev && !info.optional)
    .map(([path, info]) => `${path.split('node_modules/').at(-1)}@${info.version}`)
  const visible = new Set(production.items.map(item => `${item.name}@${item.version}`))
  for (const dependency of productionVersions) assert.ok(visible.has(dependency), dependency)
  assert.ok(!production.items.some(item => item.name === 'electron'))
  const dompurify = production.items.find(item => item.name === 'dompurify')
  assert.equal(dompurify.files.length, 2)
  const saxes = production.items.find(item => item.name === 'saxes')
  assert.match(await readSoftwareLicense(projectRoot, saxes.files[0]), /The ISC License/)
  const declarations = editor.items.filter(item => item.files.some(file => file.name === '上游许可声明'))
  assert.ok(declarations.length)
  for (const item of declarations) {
    assert.match(item.source, /^https:\/\/(?:www\.npmjs\.com|github\.com)\//)
    assert.match(item.note, /许可类型来自上游声明/)
  }
  for (const item of catalog.groups.flatMap(group => group.items)) {
    for (const file of item.files.filter(file => file.format !== 'chromium')) {
      assert.ok((await readSoftwareLicense(projectRoot, file)).trim(), `${item.name} ${item.version} ${file.name}`)
    }
  }
})

test('Chromium credits decode license entities into inert plain text', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'mindmap-license-test-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'Chromium-LICENSES.html')
  await writeFile(path, `<!doctype html>
    <script>throw Error('credits are inert')</script>
    <div class="product">
      <span class="title">Library &amp; Contributors</span>
      <span class="homepage"><a href="https://example.test">homepage</a></span>
      <div class="license"><pre>Use &lt;Software&gt;.

Keep this copyright notice.</pre></div>
    </div>`)
  const text = await readSoftwareLicense(projectRoot, { path, format: 'chromium' })
  assert.match(text, /Chromium Credits/)
  assert.match(text, /Library & Contributors\n\nhttps:\/\/example\.test/)
  assert.match(text, /Use <Software>\.\n\nKeep this copyright notice\./)
  assert.doesNotMatch(text, /<script|credits are inert/)
})
