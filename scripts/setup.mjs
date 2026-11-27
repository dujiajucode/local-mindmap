import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, writeFile, readFile, mkdir, rm, cp, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { editorChunk, removeEditorStatistics } from '../lib/editor-bundle.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const commit = '5ee941de4aa135057383af47f08b4e1b7e172c26'
const digest = '18ac30b33506841f69ec6063aeb66c579267d3a8cd73ccf1a7f050cc8f7245eb'
const upstream = `mind-map-${commit}`
const work = await mkdtemp(join(tmpdir(), 'local-mindmap-'))
const vendor = join(project, 'vendor')

try {
  const archive = join(work, 'upstream.tar.gz')
  if (process.argv[2]) {
    await cp(process.argv[2], archive)
  } else {
    const response = await fetch(`https://codeload.github.com/wanglin2/mind-map/tar.gz/${commit}`)
    if (!response.ok) throw new Error(`下载上游编辑器失败（HTTP ${response.status}）`)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive, { flags: 'wx' }))
  }
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(archive)) hash.update(bytes)
  if (hash.digest('hex') !== digest) throw new Error('编辑器归档的 SHA-256 校验失败。')
  execFileSync('tar', [
    '-xzf', archive, '-C', work, `${upstream}/dist`, `${upstream}/index.html`, `${upstream}/LICENSE`
  ])

  const unpacked = join(work, upstream)
  const html = await readFile(join(unpacked, 'index.html'), 'utf8')
  const assets = [...html.matchAll(/(?:href|src)="(dist\/[^"?]+\.(?:css|js))(?:\?[^"]*)?"/g)]
    .map(match => `/${match[1]}`)
  if (!assets.some(asset => asset === '/dist/js/app.js')) {
    throw new Error('无法定位上游 Web 编辑器入口')
  }
  const staging = await mkdtemp(join(project, '.mindmap-vendor-'))
  const next = join(staging, 'next')
  const backup = join(staging, 'previous')
  let keepBackup = false
  try {
    await mkdir(next)
    await cp(join(unpacked, 'dist'), join(next, 'dist'), { recursive: true })
    const chunkPath = join(next, editorChunk)
    await writeFile(chunkPath, removeEditorStatistics(await readFile(chunkPath)))
    await cp(join(unpacked, 'LICENSE'), join(next, 'LICENSE'))
    await writeFile(join(next, 'assets.json'), JSON.stringify({ commit, assets }, null, 2))
    let backedUp = true
    await rename(vendor, backup).catch(error => {
      if (error.code !== 'ENOENT') throw error
      backedUp = false
    })
    try {
      await rename(next, vendor)
    } catch (error) {
      if (backedUp) {
        await rename(backup, vendor).catch(restoreError => {
          keepBackup = true
          throw new Error(`无法恢复资源，旧目录位于 ${backup}。`, { cause: restoreError })
        })
      }
      throw error
    }
  } finally {
    if (!keepBackup) await rm(staging, { recursive: true, force: true })
  }
  console.log(`已准备 SimpleMindMap ${commit.slice(0, 7)} 的本地编辑器资源。`)
} finally {
  await rm(work, { recursive: true, force: true })
}
