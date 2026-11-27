import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, link, lstat, open, realpath, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, isAbsolute, sep } from 'node:path'
import createDOMPurify from 'dompurify'
import { JSDOM } from 'jsdom'
import { contentSanitizers } from '../public/content.js'
import { failure, maximumDocumentBytes, sanitizeDocument } from '../public/document-data.js'

const { rich } = contentSanitizers(createDOMPurify(new JSDOM('').window))
export { failure }
export const maximumArtifactBytes = 128 * 1024 * 1024

export function inDirectory(root, path) {
  const name = relative(root, path)
  return !isAbsolute(name) && name !== '..' && !name.startsWith(`..${sep}`)
}

function decodeDocument(source) {
  if (Buffer.byteLength(source) > maximumDocumentBytes) throw failure('TOO_LARGE', '导图文件超过 32 MiB。')
  let value
  try {
    value = JSON.parse(source.replace(/^\uFEFF/, ''))
  } catch {
    throw failure('INVALID_FILE', '这份文件不是有效的 .smm JSON。')
  }
  return sanitizeDocument(value, rich)
}

export function parseDocument(source) {
  const { wrapped, value } = decodeDocument(source)
  return { wrapped, value }
}

function fingerprint(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function identity(info) {
  return info.ino ? `${info.dev}:${info.ino}` : null
}

function tooLarge(maximumBytes) {
  const label = maximumBytes === maximumDocumentBytes ? '导图文件' : '导出文件'
  return failure('TOO_LARGE', `${label}超过 ${maximumBytes / (1024 * 1024)} MiB。`)
}

async function readChunks(path, { maximumBytes, noSymlinks }, consume) {
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) |
    (noSymlinks ? (constants.O_NOFOLLOW ?? 0) : 0)
  const handle = await open(path, flags)
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) throw failure('INVALID_FILE', '请选择一份文件。')
    if (info.size > maximumBytes) throw tooLarge(maximumBytes)
    const stream = handle.createReadStream({ end: maximumBytes, autoClose: false })
    let size = 0
    for await (const chunk of stream) {
      size += chunk.length
      if (size > maximumBytes) throw tooLarge(maximumBytes)
      consume(chunk)
    }
    return info
  } finally {
    await handle.close()
  }
}

export async function readDocument(path) {
  const chunks = []
  const info = await readChunks(path, { maximumBytes: maximumDocumentBytes }, chunk => chunks.push(chunk))
  const bytes = Buffer.concat(chunks)
  return { ...parseDocument(bytes.toString('utf8')), fingerprint: fingerprint(bytes), identity: identity(info) }
}

export async function readTextFile(path) {
  const chunks = []
  await readChunks(path, { maximumBytes: maximumDocumentBytes }, chunk => chunks.push(chunk))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw failure('INVALID_FILE', '无法读取这份 UTF-8 文本。')
  }
}

function requireExtension(path, extension = '.smm') {
  if (typeof path !== 'string' || extname(path).toLowerCase() !== extension) {
    const label = extension === '.smm' ? '思维导图' : '文件'
    throw failure('INVALID_FILE', `请选择 ${extension} ${label}。`)
  }
}

export async function canonicalDocument(path) {
  requireExtension(path)
  const actual = await realpath(path)
  if (!(await stat(actual)).isFile()) throw failure('INVALID_FILE', '请选择一份文件。')
  return actual
}

export async function directoryIdentity(path) {
  const info = await lstat(dirname(path), { bigint: true })
  if (!info.isDirectory()) throw failure('INVALID_PATH', '请选择保存文件的目录。')
  return identity(info)
}

export async function saveDestination(path, extension = '.smm') {
  requireExtension(path, extension)
  const candidate = join(await realpath(dirname(path)), basename(path))
  let actual
  try {
    actual = await realpath(candidate)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    const entry = await lstat(candidate).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (entry) throw failure('INVALID_FILE', '所选位置的文件已移动，或链接已失效。')
    return { path: candidate, exists: false, identity: null, directory: await directoryIdentity(candidate) }
  }
  requireExtension(actual, extension)
  const info = await lstat(actual, { bigint: true })
  if (!info.isFile()) throw failure('INVALID_FILE', '请选择一份文件。')
  return { path: actual, exists: true, identity: identity(info), directory: await directoryIdentity(actual) }
}

function diskConflict() {
  return failure('DISK_CONFLICT', '磁盘上的保存目标已变化。请重新选择保存位置，或下载副本后比较。')
}

async function requireWritable(path) {
  try {
    await access(path, constants.W_OK)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw diskConflict()
    throw error
  }
}

export async function saveFingerprint(path, expectedIdentity, { maximumBytes = maximumDocumentBytes, mode } = {}) {
  try {
    const hash = createHash('sha256')
    const info = await readChunks(path, { maximumBytes, noSymlinks: true }, chunk => hash.update(chunk))
    const current = await lstat(path, { bigint: true })
    if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino ||
        current.size !== info.size || current.mtimeNs !== info.mtimeNs || current.ctimeNs !== info.ctimeNs ||
        (expectedIdentity != null && identity(info) !== expectedIdentity) ||
        (mode !== undefined && (Number(info.mode) & 0o777) !== mode)) throw diskConflict()
    return hash.digest('hex')
  } catch (error) {
    if (['ENOENT', 'ELOOP', 'ENOTDIR', 'INVALID_FILE'].includes(error.code)) throw diskConflict()
    throw error
  }
}

async function verifyDirectory(path, expectedDirectory) {
  if (expectedDirectory === undefined) return
  try {
    if (await realpath(dirname(path)) !== dirname(path) ||
        await directoryIdentity(path) !== expectedDirectory) throw diskConflict()
  } catch (error) {
    if (['ENOENT', 'ELOOP', 'ENOTDIR', 'INVALID_PATH'].includes(error.code)) throw diskConflict()
    throw error
  }
}

export async function writeArtifact(path, bytes, expectedFingerprint, {
  expectedIdentity, expectedDirectory, maximumBytes = maximumArtifactBytes
} = {}) {
  if (Buffer.byteLength(bytes) > maximumBytes) throw tooLarge(maximumBytes)
  await verifyDirectory(path, expectedDirectory)

  const create = expectedFingerprint === null
  const native = expectedDirectory !== undefined
  let mode = 0o600
  if (!create) {
    const target = await lstat(path, { bigint: true }).catch(error => {
      if (error.code === 'ENOENT') throw diskConflict()
      throw error
    })
    if (!target.isFile() || (expectedIdentity != null && identity(target) !== expectedIdentity)) throw diskConflict()
    if (native) await requireWritable(path)
    mode = Number(target.mode) & 0o777
  }

  const tempPath = join(dirname(path), `.mindmap-${randomUUID()}.tmp`)
  let temporaryCreated = false
  let writtenIdentity
  try {
    const handle = await open(tempPath, 'wx', 0o600)
    temporaryCreated = true
    try {
      await handle.writeFile(bytes)
      if (!create) await handle.chmod(mode)
      await handle.sync()
      writtenIdentity = identity(await handle.stat({ bigint: true }))
    } finally {
      await handle.close()
    }
    await verifyDirectory(path, expectedDirectory)
    if (create) {
      await link(tempPath, path).catch(error => {
        if (error.code === 'EEXIST') throw diskConflict()
        throw error
      })
    } else {
      if (native) await requireWritable(path)
      const current = await saveFingerprint(path, expectedIdentity, { maximumBytes, mode })
      if (current !== expectedFingerprint) throw diskConflict()
      await rename(tempPath, path)
    }
    return { fingerprint: fingerprint(bytes), identity: writtenIdentity }
  } finally {
    if (temporaryCreated) await unlink(tempPath).catch(() => {})
  }
}

export async function writeDocument(path, source, expectedFingerprint, options) {
  const { value, changed } = decodeDocument(source)
  const output = changed ? `${JSON.stringify(value, null, 2)}\n` : source
  const saved = await writeArtifact(path, output, expectedFingerprint, { ...options, maximumBytes: maximumDocumentBytes })
  return { ...saved, sanitized: changed }
}
