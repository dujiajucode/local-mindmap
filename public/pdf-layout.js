const pointsPerMillimeter = 72 / 25.4
const pageWidth = 297 * pointsPerMillimeter
const pageHeight = 210 * pointsPerMillimeter
const margin = 10 * pointsPerMillimeter
const scale = 0.45
const overlap = 44
const tileWidth = Math.floor((pageWidth - 2 * margin) / scale)
const tileHeight = Math.floor((pageHeight - 2 * margin) / scale)
const stepX = tileWidth - overlap
const stepY = tileHeight - overlap
const maximumPages = 24
const maximumPixels = 24_000_000

export function planPdfPages(width, height) {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw Object.assign(new Error('无法读取导图图像的尺寸。'), { code: 'PDF_INVALID_SIZE' })
  }
  if (width * height > maximumPixels) {
    throw Object.assign(new Error('图像超过 A4 分页尺寸上限。请选择整图一页或收起部分分支。'), { code: 'PDF_SIZE_LIMIT' })
  }

  const columns = Math.max(1, Math.ceil((width - overlap) / stepX))
  const rows = Math.max(1, Math.ceil((height - overlap) / stepY))
  if (columns * rows > maximumPages) {
    throw Object.assign(new Error(`A4 分页最多支持 ${maximumPages} 页。请选择整图一页或收起部分分支。`),
      { code: 'PDF_PAGE_LIMIT' })
  }

  const tiles = []
  for (let row = 0; row < rows; row += 1) {
    const top = row * stepY
    for (let column = 0; column < columns; column += 1) {
      const left = column * stepX
      tiles.push({ x: left, y: top, width: Math.min(tileWidth, width - left), height: Math.min(tileHeight, height - top) })
    }
  }
  return { pageWidth, pageHeight, margin, scale, columns, rows, tiles }
}
