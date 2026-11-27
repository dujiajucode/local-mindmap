import { safeImage, safeLink } from './document-data.js'

const maximumFileBytes = 6 * 1024 * 1024
const maximumImageSide = 8192
const maximumImagePixels = 32_000_000
const maximumFormulaLength = 4000
const maximumNoteLength = 256 * 1024
const maximumTableRows = 6
const maximumTableColumns = 5
const maximumCellLength = 120
const markdownPunctuation = '\\`*_{}[]<>|~!&'
const acceptedImages = 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif,.png,.jpg,.jpeg,.gif,.webp,.bmp,.avif'
const imageTypeAliases = new Map([
  ['image/jpg', 'image/jpeg'], ['image/pjpeg', 'image/jpeg'], ['image/x-png', 'image/png'],
  ['image/x-bmp', 'image/bmp'], ['image/x-ms-bmp', 'image/bmp'], ['image/avif-sequence', 'image/avif']
])

function bitmapType(bytes) {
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

export async function readBitmap(file) {
  if (file.size > maximumFileBytes) throw new Error('图片超过大小上限，请压缩后重试。')
  const bytes = new Uint8Array(await file.slice(0, 128).arrayBuffer())
  const type = bitmapType(bytes)
  const declaredType = imageTypeAliases.get(file.type) ?? file.type
  if (!type || (declaredType && declaredType !== 'application/octet-stream' && declaredType !== type)) {
    throw new Error('请选择 PNG、JPEG、GIF、WebP、BMP 或 AVIF 图片。')
  }

  const bitmap = file.slice(0, file.size, type)
  const objectURL = URL.createObjectURL(bitmap)
  let width
  let height
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = objectURL
    })
    width = image.naturalWidth
    height = image.naturalHeight
    if (!width || !height) throw new Error()
    if (width > maximumImageSide || height > maximumImageSide || width * height > maximumImagePixels) {
      throw new Error('图片尺寸上限为每边 8192 像素、共 3200 万像素。')
    }
    await image.decode()
  } catch (error) {
    throw new Error(error?.message || '无法读取图片，请选择完好的位图文件。')
  } finally {
    URL.revokeObjectURL(objectURL)
  }

  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('无法读取所选文件。'))
    reader.readAsDataURL(bitmap)
  })
  if (!safeImage(url)) throw new Error('图片超过嵌入大小上限，请压缩后重试。')
  return { url, width, height }
}

function field(labelText, input) {
  const label = document.createElement('label')
  const name = document.createElement('span')
  name.textContent = labelText
  label.append(name, input)
  return label
}

function hint(text) {
  const paragraph = document.createElement('p')
  paragraph.className = 'editor-format-hint'
  paragraph.textContent = text
  return paragraph
}

function textInput(placeholder, maxLength) {
  const input = document.createElement('input')
  input.placeholder = placeholder
  input.maxLength = maxLength
  return input
}

function sizeSelect(minimum, maximum) {
  const select = document.createElement('select')
  for (let value = minimum; value <= maximum; value += 1) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value
    select.append(option)
  }
  return select
}

function readPlainRow(line) {
  if (!line.startsWith('|')) return null
  const cells = []
  let text = ''
  for (let index = 1; index < line.length; index += 1) {
    const character = line[index]
    if (character === '|') {
      cells.push(text.trim())
      text = ''
    } else if (character === '\\' && markdownPunctuation.includes(line[index + 1] ?? ' ')) {
      text += line[++index]
    } else if (markdownPunctuation.includes(character)) {
      return null
    } else {
      text += character
    }
  }
  return !text && cells.length ? cells : null
}

function leadingNoteTable(source) {
  const lines = []
  for (const match of source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)) {
    if (/^[ \t]*$/.test(match[1])) {
      if (lines.length) break
      continue
    }
    if (lines.length >= maximumTableRows + 2) return null
    lines.push(match)
  }
  if (lines.length < 2) return null

  const parsed = lines.map(([, line]) => readPlainRow(line))
  const columns = parsed[0]?.length
  if (!columns || columns > maximumTableColumns ||
      parsed.some(row => row?.length !== columns || row.some(cell => cell.length > maximumCellLength)) ||
      parsed[1].some(cell => cell !== '---')) return null

  const [headings, , ...rows] = parsed
  const last = lines.at(-1)
  return { cells: [headings, ...rows], start: lines[0].index, end: last.index + last[1].length }
}

function tableMarkdown(cells, newline) {
  const [headings, ...rows] = cells
  const markdownRow = row => `| ${row.map(cell => Array.from(cell.trim(), character =>
    markdownPunctuation.includes(character) ? `\\${character}` : character
  ).join('')).join(' | ')} |`
  return [markdownRow(headings), markdownRow(headings.map(() => '---')), ...rows.map(markdownRow)].join(newline)
}

export function createEditorInsert({ dialog, button, edit, getNode, isEditable, canInsertFormula, chooseAttachment }) {
  function editorForm(key, title, action) {
    const modal = dialog(`editor-insert-${key}-title`, title)
    const form = document.createElement('form')
    form.className = 'editor-format editor-insert-form'
    form.noValidate = true
    const status = document.createElement('p')
    status.className = 'editor-version-status'
    status.setAttribute('role', 'status')
    const actions = document.createElement('div')
    actions.className = 'editor-tools'
    const cancel = button('取消')
    cancel.addEventListener('click', () => modal.close())
    const submit = button(action)
    submit.type = 'submit'
    submit.classList.add('editor-primary')
    actions.append(cancel, submit)
    form.append(status, actions)
    modal.append(form)
    modal.addEventListener('keydown', event => event.stopPropagation())
    let uid
    return {
      modal, form, status, actions, submit,
      show(node, prepare) {
        if (!node?.uid || node.isGeneralization || !isEditable() || modal.open) return
        const target = getNode(node.uid)
        if (!target || target.isGeneralization) return
        uid = target.uid
        form.reset()
        status.textContent = ''
        prepare(target)
        modal.showModal()
      },
      target() {
        const target = modal.open && isEditable() && getNode(uid)
        if (target && !target.isGeneralization) return target
        status.textContent = '当前节点无法编辑，请关闭后重新选择节点。'
        return null
      },
      apply(command, ...args) {
        try {
          edit(command, ...args)
          modal.close()
        } catch {
          status.textContent = '无法完成修改，请重试。'
        }
      }
    }
  }

  const picture = editorForm('image', '节点图片', '保存图片')
  const file = document.createElement('input')
  file.type = 'file'
  file.accept = acceptedImages
  file.autofocus = true
  const imageTitle = textInput('可选', 1024)
  const preview = document.createElement('img')
  preview.className = 'editor-format-preview'
  preview.alt = ''
  const removeImage = button('移除图片')
  removeImage.classList.add('editor-danger')
  const imageHint = hint('支持 PNG、JPEG、GIF、WebP、BMP 和 AVIF，单张约 6 MiB。')
  const fileField = field('选择本地图片', file)
  picture.form.prepend(fileField, imageHint, field('图片说明', imageTitle))
  let readingImage = 0
  let originalPreview = ''
  let selectedImage

  function showPreview(url) {
    const source = safeImage(url)
    if (source.startsWith('data:image/') || source.startsWith('/dist/img/')) {
      preview.src = source
      fileField.before(preview)
    } else {
      preview.removeAttribute('src')
      preview.remove()
    }
  }

  function clearImageFile() {
    readingImage += 1
    file.value = ''
    selectedImage = null
    picture.submit.disabled = false
    picture.status.textContent = ''
  }

  file.addEventListener('change', async () => {
    const selected = file.files[0]
    const request = ++readingImage
    selectedImage = null
    showPreview(originalPreview)
    picture.submit.disabled = Boolean(selected)
    picture.status.textContent = selected ? '正在读取图片…' : ''
    if (!selected) return
    try {
      const bitmap = await readBitmap(selected)
      if (!picture.modal.open || request !== readingImage) return
      selectedImage = bitmap
      showPreview(bitmap.url)
      picture.submit.disabled = false
      picture.status.textContent = ''
    } catch (error) {
      if (!picture.modal.open || request !== readingImage) return
      picture.status.textContent = error?.message || '无法读取所选图片。'
    }
  })
  picture.form.addEventListener('submit', event => {
    event.preventDefault()
    const target = picture.target()
    if (!target || picture.submit.disabled) return
    const url = target.getData('image')
    const size = target.getData('imageSize')
    const title = imageTitle.value.trim()
    if (selectedImage) picture.apply('SET_NODE_IMAGE', target, { ...selectedImage, title })
    else if (url && size && (target.getData('imageTitle') ?? '') === title) picture.modal.close()
    else if (url && size?.width > 0 && size?.height > 0) {
      picture.apply('SET_NODE_IMAGE', target, { url, width: size.width, height: size.height, custom: size.custom, title })
    } else {
      picture.status.textContent = '请选择一张本地图片。'
      file.focus()
    }
  })
  removeImage.addEventListener('click', () => {
    const target = picture.target()
    if (target?.getData('image')) picture.apply('SET_NODE_IMAGE', target, null)
  })
  picture.modal.addEventListener('close', () => {
    if (picture.modal.open) return
    clearImageFile()
    originalPreview = ''
    showPreview('')
  })

  const link = editorForm('link', '节点超链接', '保存链接')
  const linkAddress = textInput('https://example.com', 4096)
  linkAddress.type = 'url'
  linkAddress.autofocus = true
  const linkName = textInput('可选', 1024)
  const removeLink = button('移除链接')
  removeLink.classList.add('editor-danger')
  link.form.prepend(field('链接地址', linkAddress), hint('支持 HTTPS、HTTP 和电子邮件地址（mailto:）。'),
    field('链接名称', linkName))
  linkAddress.addEventListener('input', () => {
    link.status.textContent = ''
    linkAddress.removeAttribute('aria-invalid')
  })
  link.form.addEventListener('submit', event => {
    event.preventDefault()
    const target = link.target()
    if (!target) return
    const url = safeLink(linkAddress.value.trim())
    if (!url) {
      link.status.textContent = '请输入有效的 https://、http:// 或 mailto: 地址。'
      linkAddress.setAttribute('aria-invalid', 'true')
      linkAddress.focus()
      return
    }
    const name = linkName.value.trim()
    if (target.getData('hyperlink') === url && (target.getData('hyperlinkTitle') ?? '') === name) link.modal.close()
    else link.apply('SET_NODE_HYPERLINK', target, url, name)
  })
  removeLink.addEventListener('click', () => {
    const target = link.target()
    if (target?.getData('hyperlink')) link.apply('SET_NODE_HYPERLINK', target, '', '')
  })

  const attachment = editorForm('attachment', '节点附件', '保存附件')
  attachment.form.classList.add('editor-attachment-form')
  const attachmentType = document.createElement('select')
  attachmentType.replaceChildren(new Option('网页链接', 'url'), new Option('本机文件或文件夹', 'local'))
  const attachmentAddress = textInput('https://example.com', 4096)
  attachmentAddress.type = 'url'
  attachmentAddress.autofocus = true
  const attachmentWeb = field('附件地址', attachmentAddress)
  const attachmentName = textInput('可选', 1024)
  const attachmentPath = textInput('尚未选择', 4096)
  attachmentPath.readOnly = true
  const chooseFile = button('选择文件…')
  const chooseFolder = button('选择文件夹…')
  const attachmentPicker = document.createElement('div')
  attachmentPicker.className = 'editor-attachment-picker'
  attachmentPicker.append(chooseFile, chooseFolder)
  const useRelativePath = document.createElement('input')
  useRelativePath.type = 'checkbox'
  const relativePathLabel = field('使用相对于导图的路径', useRelativePath)
  relativePathLabel.className = 'editor-attachment-relative'
  relativePathLabel.prepend(useRelativePath)
  const attachmentLocal = document.createElement('div')
  attachmentLocal.className = 'editor-attachment-local'
  attachmentLocal.append(field('附件路径', attachmentPath), attachmentPicker, relativePathLabel)
  const removeAttachment = button('移除附件')
  removeAttachment.classList.add('editor-danger')
  attachment.form.prepend(field('附件类型', attachmentType), attachmentWeb, attachmentLocal, field('附件名称', attachmentName),
    hint('导图保存附件的地址或路径。点击画布中的回形针可打开附件。'))
  let originalAttachment
  let selectedAttachment
  let suggestedAttachmentName = ''
  let attachmentRequest = 0
  let choosingAttachment = false

  function updateAttachmentForm() {
    const isLocal = attachmentType.value === 'local'
    attachmentWeb.hidden = isLocal
    attachmentLocal.hidden = !isLocal
    const relativePath = selectedAttachment?.relativePath
    relativePathLabel.hidden = !relativePath
    const path = localAttachmentPath()
    attachmentPath.value = path
    attachmentPath.title = path
    attachmentType.disabled = attachment.submit.disabled = removeAttachment.disabled = choosingAttachment
    chooseFile.disabled = chooseFolder.disabled = choosingAttachment || !chooseAttachment
  }

  function localAttachmentPath() {
    if (useRelativePath.checked && selectedAttachment?.relativePath) return selectedAttachment.relativePath
    if (selectedAttachment) return selectedAttachment.path
    return originalAttachment.local ? originalAttachment.reference : ''
  }

  async function pickAttachment(kind) {
    if (choosingAttachment || !chooseAttachment || !attachment.target()) return
    const picker = kind === 'file' ? chooseFile : chooseFolder
    const request = ++attachmentRequest
    choosingAttachment = true
    attachment.status.textContent = ''
    updateAttachmentForm()
    try {
      const result = await chooseAttachment(kind)
      if (!attachment.modal.open || request !== attachmentRequest) return
      if (result?.canceled) return
      if (!result?.ok || !result.path) {
        attachment.status.textContent = result?.message || '无法选择附件，请重试。'
        return
      }
      selectedAttachment = result
      useRelativePath.checked = false
      if (!attachmentName.value.trim() || attachmentName.value === suggestedAttachmentName) {
        suggestedAttachmentName = (result.name ?? '').slice(0, attachmentName.maxLength)
        attachmentName.value = suggestedAttachmentName
      }
    } catch (error) {
      if (attachment.modal.open && request === attachmentRequest) {
        attachment.status.textContent = error?.message || '无法选择附件，请重试。'
      }
    } finally {
      if (request === attachmentRequest) {
        choosingAttachment = false
        updateAttachmentForm()
        if (attachment.modal.open && isEditable()) picker.focus()
      }
    }
  }

  function clearAttachmentError() {
    attachment.status.textContent = ''
    attachmentAddress.removeAttribute('aria-invalid')
  }

  function attachmentTarget() {
    const target = attachment.target()
    if (!target) return null
    if ((target.getData('attachmentUrl') ?? '') === originalAttachment.reference &&
        (target.getData('attachmentName') ?? '') === originalAttachment.name) return target
    attachment.status.textContent = '附件已更新，请重新打开后再编辑。'
    return null
  }

  chooseFile.addEventListener('click', () => void pickAttachment('file'))
  chooseFolder.addEventListener('click', () => void pickAttachment('folder'))
  attachmentType.addEventListener('change', () => {
    clearAttachmentError()
    updateAttachmentForm()
  })
  attachmentAddress.addEventListener('input', clearAttachmentError)
  useRelativePath.addEventListener('change', () => {
    clearAttachmentError()
    updateAttachmentForm()
  })
  attachment.form.addEventListener('submit', event => {
    event.preventDefault()
    if (choosingAttachment) return
    const target = attachmentTarget()
    if (!target) return
    const isLocal = attachmentType.value === 'local'
    const reference = isLocal ? localAttachmentPath() : safeLink(attachmentAddress.value.trim(), false)
    if (!reference) {
      attachment.status.textContent = isLocal ? '请选择本机文件或文件夹。' : '请输入有效的 HTTPS 或 HTTP 附件地址。'
      if (isLocal) chooseFile.focus()
      else {
        attachmentAddress.setAttribute('aria-invalid', 'true')
        attachmentAddress.focus()
      }
      return
    }
    const name = attachmentName.value === originalAttachment.name ? originalAttachment.name : attachmentName.value.trim()
    if (reference === originalAttachment.reference && name === originalAttachment.name) attachment.modal.close()
    else attachment.apply('SET_NODE_ATTACHMENT', target, reference, name)
  })
  removeAttachment.addEventListener('click', () => {
    const target = attachmentTarget()
    if (target && !choosingAttachment && originalAttachment.reference) {
      attachment.apply('SET_NODE_ATTACHMENT', target, '', '')
    }
  })

  const noteTable = editorForm('table', '备注表格', '应用表格')
  const tableRows = sizeSelect(0, maximumTableRows)
  tableRows.autofocus = true
  const tableColumns = sizeSelect(1, maximumTableColumns)
  const dimensions = document.createElement('div')
  dimensions.className = 'editor-note-table-dimensions'
  dimensions.append(field('数据行数', tableRows), field('列数', tableColumns))
  const tableHint = hint('')
  const tableScroll = document.createElement('div')
  tableScroll.className = 'editor-note-table-scroll'
  const table = document.createElement('table')
  table.className = 'editor-note-table'
  table.setAttribute('aria-label', '备注表格预览')
  tableScroll.append(table)
  noteTable.form.prepend(tableHint, dimensions, tableScroll)
  let tableSource
  let existingTable
  let grid

  function visibleTable() {
    return Array.from({ length: Number(tableRows.value) + 1 }, (_, row) =>
      Array.from({ length: Number(tableColumns.value) }, (_, column) => grid[row]?.[column] ?? ''))
  }

  function renderTable() {
    const heading = document.createElement('thead')
    const body = document.createElement('tbody')
    for (const [row, cells] of visibleTable().entries()) {
      const target = (row ? body : heading).insertRow()
      for (const [column, value] of cells.entries()) {
        const cell = document.createElement(row ? 'td' : 'th')
        if (!row) cell.scope = 'col'
        const label = `第 ${column + 1} 列`
        const input = textInput(row ? '' : label, maximumCellLength)
        input.setAttribute('aria-label', row ? `第 ${row} 行${label}` : `${label}表头`)
        input.value = value
        input.addEventListener('input', () => {
          (grid[row] ??= [])[column] = input.value
          noteTable.status.textContent = ''
        })
        cell.append(input)
        target.append(cell)
      }
    }
    table.replaceChildren(heading, body)
  }

  tableRows.addEventListener('change', renderTable)
  tableColumns.addEventListener('change', renderTable)
  noteTable.form.addEventListener('submit', event => {
    event.preventDefault()
    const target = noteTable.target()
    if (!target) return
    if ((target.getData('note') ?? '') !== tableSource) {
      noteTable.status.textContent = '节点备注已更新，请重新打开表格再编辑。'
      return
    }
    const cells = visibleTable()
    const newline = tableSource.match(/\r\n|\r|\n/)?.[0] ?? '\n'
    const markdown = tableMarkdown(cells, newline)
    if (existingTable && markdown === tableMarkdown(existingTable.cells, newline)) {
      noteTable.modal.close()
      return
    }
    if (!cells[0].some(value => value.trim())) {
      noteTable.status.textContent = '请填写至少一个表头。'
      table.querySelector('input').focus()
      return
    }
    const note = existingTable
      ? tableSource.slice(0, existingTable.start) + markdown + tableSource.slice(existingTable.end)
      : tableSource ? markdown + newline + newline + tableSource : markdown
    if (note.length > maximumNoteLength) {
      noteTable.status.textContent = '备注超过长度上限，请减少表格内容。'
      return
    }
    noteTable.apply('SET_NODE_NOTE', target, note)
  })

  const formula = editorForm('formula', '插入公式', '插入公式')
  const latexInput = textInput('例如 x^2 + y^2 = r^2', maximumFormulaLength)
  latexInput.autofocus = true
  formula.form.prepend(field('LaTeX 公式', latexInput), hint('公式将添加到当前节点的文本末尾。'))
  latexInput.addEventListener('input', () => {
    formula.status.textContent = ''
    latexInput.removeAttribute('aria-invalid')
  })
  formula.form.addEventListener('submit', event => {
    event.preventDefault()
    const target = formula.target()
    if (!target) return
    if (!canInsertFormula()) {
      formula.status.textContent = '当前导图未启用富文本。'
      return
    }
    const latex = latexInput.value.trim()
    try {
      if (!latex || latex.length > maximumFormulaLength) throw new Error()
      window.localMindmapContent.katex.renderToString(latex, { throwOnError: true })
    } catch {
      formula.status.textContent = '请输入有效的 LaTeX 公式，最多 4000 个字符。'
      latexInput.setAttribute('aria-invalid', 'true')
      latexInput.focus()
      return
    }
    formula.apply('INSERT_FORMULA', latex, [target])
  })

  return {
    dialogs: [picture.modal, link.modal, attachment.modal, formula.modal, noteTable.modal],
    openImage(node) {
      picture.show(node, target => {
        clearImageFile()
        const hasImage = Boolean(target.getData('image'))
        originalPreview = hasImage ? target.getImageUrl?.() ?? target.getData('image') : ''
        imageTitle.value = target.getData('imageTitle') ?? ''
        showPreview(originalPreview)
        if (hasImage) picture.actions.prepend(removeImage)
        else removeImage.remove()
      })
    },
    openLink(node) {
      link.show(node, target => {
        linkAddress.value = target.getData('hyperlink') ?? ''
        linkName.value = target.getData('hyperlinkTitle') ?? ''
        linkAddress.removeAttribute('aria-invalid')
        if (linkAddress.value) link.actions.prepend(removeLink)
        else removeLink.remove()
      })
    },
    openAttachment(node) {
      attachment.show(node, target => {
        const reference = target.getData('attachmentUrl') ?? ''
        const name = target.getData('attachmentName') ?? ''
        const local = Boolean(reference && !safeLink(reference, false))
        originalAttachment = { reference, name, local }
        selectedAttachment = undefined
        suggestedAttachmentName = ''
        choosingAttachment = false
        attachmentRequest += 1
        attachmentType.value = local ? 'local' : 'url'
        attachmentAddress.value = local ? '' : reference
        attachmentName.value = name
        useRelativePath.checked = false
        clearAttachmentError()
        if (reference) attachment.actions.prepend(removeAttachment)
        else removeAttachment.remove()
        updateAttachmentForm()
      })
    },
    openTable(node) {
      noteTable.show(node, target => {
        tableSource = target.getData('note') ?? ''
        existingTable = leadingNoteTable(tableSource)
        const cells = existingTable?.cells ?? [['列 1', '列 2'], ['', '']]
        tableRows.value = cells.length - 1
        tableColumns.value = cells[0].length
        grid = cells.map(row => row.slice())
        tableHint.textContent = existingTable ? '编辑备注开头的表格。' : '表格将插入备注开头。'
        renderTable()
      })
    },
    openFormula(node) {
      if (canInsertFormula()) formula.show(node, () => latexInput.removeAttribute('aria-invalid'))
    }
  }
}
