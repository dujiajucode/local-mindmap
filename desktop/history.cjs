const { createHash, randomUUID } = require('node:crypto')
const { constants } = require('node:fs')
const { lstat, mkdir, mkdtemp, open, opendir, realpath, rename, rm } = require('node:fs/promises')
const { isAbsolute, join, resolve } = require('node:path')

const versionId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const documentFingerprint = /^[0-9a-f]{64}$/
const metadataLimit = 2048
const labelLimit = 120
const metadataReadFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
const unreadableEntry = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'])

function failure(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code })
}

function missingVersion() {
  return failure('HISTORY_NOT_FOUND', '找不到该版本，请刷新版本记录。')
}

function damagedVersion(cause) {
  return failure('HISTORY_CORRUPT', '该版本的记录或导图内容已损坏。', cause)
}

function storageFailure(cause) {
  if (typeof cause?.code === 'string' && cause.code.startsWith('HISTORY_')) return cause
  if (cause?.code === 'ENOSPC') return failure('ENOSPC', '磁盘空间不足，无法保存本地版本。', cause)
  if (cause?.code === 'TOO_LARGE') return failure('TOO_LARGE', '导图文件超过 32 MiB。', cause)
  return failure('HISTORY_UNAVAILABLE', '无法访问本地版本记录。', cause)
}

async function entryAt(path) {
  try {
    return await lstat(path, { bigint: true })
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function identity(entry) {
  return entry.ino ? `${entry.dev}:${entry.ino}` : null
}

async function readMetadata(path) {
  const entry = await entryAt(path)
  if (!entry?.isFile() || entry.size < 1 || entry.size > metadataLimit) return null
  const handle = await open(path, metadataReadFlags)
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile() || identity(info) !== identity(entry) || info.size !== entry.size) return null
    const buffer = Buffer.alloc(metadataLimit + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (BigInt(bytesRead) !== entry.size) return null
    return JSON.parse(buffer.toString('utf8', 0, bytesRead))
  } finally {
    await handle.close()
  }
}

async function writeMetadata(path, data) {
  const handle = await open(path, 'wx', 0o600)
  try {
    await handle.writeFile(JSON.stringify(data), 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
}

function validDate(value) {
  const date = typeof value === 'string' ? new Date(value) : null
  return date && Number.isFinite(date.valueOf()) && date.toISOString() === value
}

async function storedVersion(directory, id) {
  const folder = join(directory, id)
  try {
    const version = await entryAt(folder)
    if (!version?.isDirectory() || await realpath(folder) !== folder) return null
    const metadata = await readMetadata(join(folder, 'metadata.json'))
    if (metadata?.id !== id || typeof metadata.label !== 'string' || !metadata.label.trim() ||
        [...metadata.label].length > labelLimit || !validDate(metadata.createdAt) ||
        typeof metadata.fingerprint !== 'string' || !documentFingerprint.test(metadata.fingerprint)) return null
    const path = join(folder, 'snapshot.smm')
    const snapshot = await entryAt(path)
    if (!snapshot?.isFile() || snapshot.size < 1) return null
    return { path, fingerprint: metadata.fingerprint, version: { id, label: metadata.label, createdAt: metadata.createdAt } }
  } catch (error) {
    if (error instanceof SyntaxError || unreadableEntry.has(error.code)) return null
    throw error
  }
}

function versionLabel(label = '手动版本') {
  const description = typeof label === 'string' ? label.trim() : null
  if (description === null || description.length > 2 * labelLimit || [...description].length > labelLimit) {
    throw failure('HISTORY_INVALID_LABEL', '版本说明最多 120 个字符。')
  }
  return description || '手动版本'
}

function createHistory({ directory, readDocument, writeDocument }) {
  const root = resolve(directory)

  async function documentDirectory(documentPath, create) {
    if (typeof documentPath !== 'string' || !isAbsolute(documentPath)) {
      throw failure('HISTORY_INVALID_DOCUMENT', '请先保存导图，再记录版本。')
    }
    const original = resolve(documentPath)
    const canonicalPath = await realpath(original).catch(error => {
      if (error.code === 'ENOENT') return original
      throw error
    })
    if (create) await mkdir(root, { recursive: true, mode: 0o700 })
    const base = await entryAt(root)
    if (!base) return null
    if (!base.isDirectory()) throw storageFailure()
    const key = createHash('sha256').update(canonicalPath).digest('hex')
    const folder = join(await realpath(root), key)
    if (create) {
      await mkdir(folder, { mode: 0o700 }).catch(error => {
        if (error.code !== 'EEXIST') throw error
      })
    }
    const entry = await entryAt(folder)
    if (!entry) return null
    if (!entry.isDirectory() || await realpath(folder) !== folder) throw storageFailure()
    return folder
  }

  async function loadSnapshot(documentPath, id) {
    if (typeof id !== 'string' || !versionId.test(id)) throw missingVersion()
    try {
      const folder = await documentDirectory(documentPath, false)
      if (!folder) throw missingVersion()
      const saved = await storedVersion(folder, id)
      if (!saved) {
        if (await entryAt(join(folder, id))) throw damagedVersion()
        throw missingVersion()
      }
      const document = await readDocument(saved.path).catch(error => { throw damagedVersion(error) })
      const entry = await entryAt(saved.path)
      if (!entry?.isFile() || identity(entry) !== document.identity ||
          document.fingerprint !== saved.fingerprint || await realpath(saved.path) !== saved.path) throw damagedVersion()
      return { path: saved.path, document }
    } catch (error) {
      throw storageFailure(error)
    }
  }

  return {
    async list(documentPath) {
      try {
        const folder = await documentDirectory(documentPath, false)
        if (!folder) return []
        const history = await opendir(folder)
        const entries = []
        for await (const item of history) {
          if (!item.isDirectory() || !versionId.test(item.name)) continue
          const saved = await storedVersion(folder, item.name)
          if (saved) entries.push(saved.version)
        }
        return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id))
      } catch (error) {
        throw storageFailure(error)
      }
    },

    async create(documentPath, source, label) {
      const description = versionLabel(label)
      if (typeof source !== 'string') throw failure('HISTORY_INVALID_SOURCE', '没有收到可保存的导图内容。')
      let staging
      try {
        const folder = await documentDirectory(documentPath, true)
        staging = await mkdtemp(join(folder, '.staging-'))
        const expectedDirectory = identity(await entryAt(staging))
        const saved = await writeDocument(join(staging, 'snapshot.smm'), source, null, { expectedDirectory })
        if (typeof saved?.fingerprint !== 'string' || !documentFingerprint.test(saved.fingerprint)) throw storageFailure()
        const version = { id: randomUUID(), label: description, createdAt: new Date().toISOString() }
        await writeMetadata(join(staging, 'metadata.json'), { ...version, fingerprint: saved.fingerprint })
        await rename(staging, join(folder, version.id))
        staging = undefined
        return version
      } catch (error) {
        throw storageFailure(error)
      } finally {
        if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {})
      }
    },

    async snapshot(documentPath, id) {
      const { path } = await loadSnapshot(documentPath, id)
      return path
    },

    async read(documentPath, id) {
      const { document } = await loadSnapshot(documentPath, id)
      return { wrapped: document.wrapped, value: document.value }
    }
  }
}

module.exports = { createHistory }
