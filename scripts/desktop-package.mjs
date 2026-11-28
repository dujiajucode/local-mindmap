import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { loadSoftwareLicenses } from '../lib/software-licenses.cjs'
import { buildDocumentIcon } from './build-document-icon.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const { productName } = require('../package.json')
const outputDirectory = resolve(project, process.env.LOCAL_MINDMAP_PACKAGE_OUT_DIR || 'build/desktop')
const bundle = join(outputDirectory, `${productName}-darwin-arm64`, `${productName}.app`)
const runtimeVersion = '24.22.3'
const archiveName = `node-v${runtimeVersion}-darwin-arm64.tar.xz`
const archiveDigest = '1d64136c8a43d648d1b3bad10797a4c995b1ca032d2bde8799de43b37f058fe5'
const archiveSource = `https://nodejs.org/dist/v${runtimeVersion}/${archiveName}`
const forgeManifestPath = require.resolve('@electron-forge/cli/package.json')
const forgeExecutable = join(dirname(forgeManifestPath), require(forgeManifestPath).bin['electron-forge'])

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('此命令需要 Apple Silicon Mac 上的 arm64 Node.js。')
}

await access(join(project, 'desktop', 'main.cjs'))
await access(join(project, 'vendor', 'LICENSE')).catch(() => {
  throw new Error('请先运行 npm run setup 准备本地编辑器资源。')
})

const staging = await mkdtemp(join(tmpdir(), 'local-mindmap-package-'))
try {
  const localArchive = process.env.LOCAL_MINDMAP_NODE_ARCHIVE
  const archive = localArchive || join(staging, archiveName)
  const runtime = join(staging, 'runtime')
  const applicationResources = join(staging, 'local-mindmap')
  await mkdir(runtime)
  await mkdir(applicationResources)
  buildDocumentIcon(join(staging, 'document-icon.node'))

  if (!localArchive) {
    const response = await fetch(archiveSource, { signal: AbortSignal.timeout(300_000) })
    if (!response.ok) throw new Error(`下载 Node.js 运行时失败（HTTP ${response.status}）。`)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive, { flags: 'wx' }))
  }
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(archive)) hash.update(bytes)
  if (hash.digest('hex') !== archiveDigest) throw new Error('Node.js 运行时的 SHA-256 校验失败。')

  const archiveDirectory = archiveName.slice(0, -'.tar.xz'.length)
  execFileSync('/usr/bin/tar', [
    '-xJf', archive, '-C', runtime, '--strip-components', '1',
    `${archiveDirectory}/bin/node`, `${archiveDirectory}/LICENSE`
  ], { stdio: 'inherit' })
  await writeFile(join(runtime, 'version'), `${runtimeVersion}\n`, { flag: 'wx' })

  const resourceNames = [
    'server.mjs', 'mcp.mjs', 'lib', 'public', 'vendor', 'package.json', 'package-lock.json', 'examples', 'LICENSE', 'licenses'
  ]
  await Promise.all(resourceNames.map(name => cp(join(project, name), join(applicationResources, name), { recursive: true })))
  await writeFile(join(applicationResources, 'build-date'), `${new Date().toISOString()}\n`, { flag: 'wx' })
  execFileSync('npm', [
    'ci', '--omit=dev', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'
  ], { cwd: applicationResources, stdio: 'inherit' })
  const saxesDirectory = join(applicationResources, 'node_modules', 'saxes')
  const saxesManifest = JSON.parse(await readFile(join(saxesDirectory, 'package.json'), 'utf8'))
  await cp(join(project, 'scripts', 'licenses', `saxes-${saxesManifest.version}.txt`), join(saxesDirectory, 'LICENSE'))
  await loadSoftwareLicenses({ projectRoot: applicationResources, runtimeExecutable: join(runtime, 'bin', 'node') })

  execFileSync(process.execPath, [forgeExecutable, 'package', '--platform=darwin', '--arch=arm64'], {
    cwd: project,
    env: { ...process.env, LOCAL_MINDMAP_PACKAGE_RESOURCES: staging, LOCAL_MINDMAP_PACKAGE_OUT_DIR: outputDirectory },
    stdio: 'inherit'
  })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', bundle], { stdio: 'inherit' })
  console.log(`桌面应用已生成。${bundle}`)
} finally {
  await rm(staging, { force: true, recursive: true })
}
