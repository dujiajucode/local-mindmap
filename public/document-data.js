export const maximumDocumentBytes = 32 * 1024 * 1024
const maximumTextLength = 256 * 1024
const maximumImageLength = 8 * 1024 * 1024
const maximumAttachmentLength = 4096
const maximumNodes = 10_000
const maximumDepth = 128
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype'])
const bitmap = /^data:image\/(?:png|jpeg|gif|webp|bmp|avif);base64,[a-z0-9+/]+={0,2}$/i

export function failure(code, message) {
  return Object.assign(new Error(message), { code })
}

export function rootFilenameStem(title) {
  if (typeof title !== 'string') return
  const text = title.replace(/[/\\:\s\p{Cc}]+/gu, ' ')
    .replace(/[. ]+$/, '').replace(/\.smm$/i, '').replace(/^[. ]+|[. ]+$/g, '')
  const encoder = new TextEncoder()
  let stem = ''
  let length = 0
  for (const character of text) {
    length += encoder.encode(character).byteLength
    if (length > 240) break
    stem += character
  }
  return stem.trimEnd() || undefined
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function safeLink(value, allowMail = true) {
  if (typeof value !== 'string' || value.length > 4096) return ''
  try {
    const parsed = new URL(value)
    if (parsed.username || parsed.password) return ''
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ||
      (allowMail && parsed.protocol === 'mailto:') ? parsed.href : ''
  } catch {
    return ''
  }
}

export function attachmentReference(value) {
  if (typeof value !== 'string' || value.length > maximumAttachmentLength || /\p{Cc}/u.test(value)) return ''
  const reference = value.trim()
  if (!reference) return ''
  const link = safeLink(reference, false)
  if (link) return link
  if (/^[a-z]:[/\\]/i.test(reference) || !/^[a-z][a-z\d+.-]*:/i.test(reference)) return value
  if (!/^file:\/\//i.test(reference)) return ''
  try {
    const local = new URL(reference)
    return local.pathname.startsWith('/') && !local.search && !local.hash ? value : ''
  } catch {
    return ''
  }
}

export function isRelativeAttachment(reference) {
  return typeof reference === 'string' && Boolean(reference.trim()) && !reference.startsWith('/') &&
    !reference.startsWith('\\\\') && !/^[a-z][a-z\d+.-]*:/i.test(reference.trimStart())
}

export function prepareAttachmentRebase(root, fromDirectory, toDirectory) {
  if (!fromDirectory || fromDirectory === toDirectory) return
  const directory = fromDirectory.split('/').filter(Boolean)
  const updates = []

  function rewrite(data) {
    const reference = data.attachmentUrl
    if (!isRelativeAttachment(reference)) return
    const parts = directory.slice()
    for (const part of reference.split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    const path = `/${parts.join('/')}`
    if (path.length > maximumAttachmentLength) {
      throw failure('ATTACHMENT_PATH_TOO_LONG', '另存后附件路径过长。请先移除该附件或将导图保存到原目录。')
    }
    updates.push({ data, path })
  }

  function visit(node) {
    rewrite(node.data)
    const { generalization } = node.data
    if (Array.isArray(generalization)) generalization.forEach(rewrite)
    else if (generalization) rewrite(generalization)
    node.children?.forEach(visit)
  }
  visit(root)
  if (updates.length) return () => {
    for (const { data, path } of updates) data.attachmentUrl = path
  }
}

export function safeImage(value) {
  if (typeof value !== 'string' || value.length > maximumImageLength) return ''
  if (bitmap.test(value) || /^\/dist\/img\/[\w.%/-]+$/u.test(value) && !value.includes('..')) return value
  return safeLink(value, false)
}

export function bitmapType(bytes) {
  const header = String.fromCharCode(...bytes)
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(header)) return 'image/gif'
  if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp'
  if (header.startsWith('BM')) return 'image/bmp'
  if (bytes.length < 16 || header.slice(4, 8) !== 'ftyp') return ''
  const boxLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  const brands = header.slice(8, 12) + header.slice(16, Math.min(boxLength, bytes.length))
  for (let offset = 0; offset + 4 <= brands.length; offset += 4) {
    if (['avif', 'avis'].includes(brands.slice(offset, offset + 4))) return 'image/avif'
  }
  return ''
}

export function sanitizeDocument(value, cleanRichText) {
  const wrapped = record(value) && Object.hasOwn(value, 'root')
  const root = wrapped ? value.root : value
  const invalid = () => failure('INVALID_FILE', '导图节点或文档配置无效。')
  const check = (entry, depth) => {
    if (depth > maximumDepth * 2 + 16) throw failure('TOO_LARGE', '导图数据嵌套过深。')
    if (!entry || typeof entry !== 'object') return
    for (const [key, child] of Object.entries(entry)) {
      if (forbiddenKeys.has(key)) throw invalid()
      check(child, depth + 1)
    }
  }
  check(value, 0)
  if (wrapped && ((value.theme != null && (!record(value.theme) ||
      (value.theme.config != null && !record(value.theme.config)))) ||
      (value.view != null && !record(value.view)))) throw invalid()

  let changed = false
  let count = 0
  const uids = new Set()
  const rewrite = (data, key, next) => {
    if (Object.hasOwn(data, key) && data[key] !== next) {
      data[key] = next
      changed = true
    }
  }
  const clean = data => {
    if (!record(data) || typeof data.text !== 'string') throw invalid()
    if (++count > maximumNodes || data.text.length > maximumTextLength ||
        (typeof data.note === 'string' && data.note.length > maximumTextLength)) {
      throw failure('TOO_LARGE', '导图节点数量或文字超过上限。')
    }
    if (data.note != null && typeof data.note !== 'string') throw invalid()
    const { uid } = data
    if (uid != null && uid !== '') {
      if (typeof uid !== 'string' || uid.length > 1024 || uid in Object.prototype ||
          forbiddenKeys.has(uid) || uids.has(uid)) {
        throw failure('INVALID_UID', '导图中存在无效或重复的节点 ID。')
      }
      uids.add(uid)
    }
    if (data.richText) rewrite(data, 'text', cleanRichText(data.text))
    if (data.hyperlink) rewrite(data, 'hyperlink', safeLink(data.hyperlink))
    if (data.attachmentUrl) rewrite(data, 'attachmentUrl', attachmentReference(data.attachmentUrl))
    if (data.imgMap != null) {
      if (!record(data.imgMap)) throw invalid()
      for (const [key, image] of Object.entries(data.imgMap)) {
        if (key in Object.prototype) throw invalid()
        rewrite(data.imgMap, key, safeImage(image))
      }
    }
    if (data.image) {
      const images = root?.data?.imgMap
      const image = typeof data.image === 'string' && record(images) && Object.hasOwn(images, data.image)
        ? images[data.image] && data.image
        : safeImage(data.image)
      rewrite(data, 'image', image)
      if (image && !record(data.imageSize)) throw invalid()
    }
    if (data.generalization != null) {
      for (const summary of Array.isArray(data.generalization) ? data.generalization : [data.generalization]) {
        if (!record(summary) || summary.generalization != null) throw invalid()
        clean(summary)
      }
    }
  }
  const visit = (node, depth) => {
    if (depth > maximumDepth) throw failure('TOO_LARGE', '导图分支超过最大深度。')
    if (!record(node) || (node.children != null && !Array.isArray(node.children))) throw invalid()
    clean(node.data)
    for (const child of node.children ?? []) visit(child, depth + 1)
  }
  visit(root, 1)
  if (value.theme?.config?.backgroundImage && value.theme.config.backgroundImage !== 'none') {
    rewrite(value.theme.config, 'backgroundImage', safeImage(value.theme.config.backgroundImage) || 'none')
  }
  return { wrapped, value, changed }
}
