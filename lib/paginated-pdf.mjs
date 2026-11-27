import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { planPdfPages } from '../public/pdf-layout.js'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
const workerTask = 'paginate-pdf'

function invalidPng() {
  return Object.assign(new Error('无法读取导出预览中的 PNG 图像。'), { code: 'INVALID_EXPORT_PNG' })
}

function inspectPng(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(pngSignature) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] || bytes[27] || bytes[28]) {
    throw invalidPng()
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const plan = planPdfPages(width, height)
  let hasImageData = false
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset)
    const kind = bytes.toString('ascii', offset + 4, offset + 8)
    const next = offset + length + 12
    if (next > bytes.length || ['IHDR', 'acTL', 'fcTL', 'fdAT'].includes(kind)) break
    if (kind === 'IDAT' && length) hasImageData = true
    if (kind === 'IEND') {
      if (hasImageData && !length && next === bytes.length) return { width, height, plan }
      break
    }
    offset = next
  }
  throw invalidPng()
}

async function encodePdf(bytes, { width, height, plan }) {
  const { PDFDocument, clip, endPath, popGraphicsState, pushGraphicsState, rectangle } = await import('pdf-lib')
  const { pageWidth, pageHeight, margin, scale, tiles } = plan
  const document = await PDFDocument.create()
  let image
  try {
    image = await document.embedPng(bytes)
  } catch {
    throw invalidPng()
  }
  const imageWidth = width * scale
  const imageHeight = height * scale
  const top = pageHeight - margin
  for (const tile of tiles) {
    const page = document.addPage([pageWidth, pageHeight])
    const contentHeight = tile.height * scale
    page.pushOperators(
      pushGraphicsState(),
      rectangle(margin, top - contentHeight, tile.width * scale, contentHeight),
      clip(),
      endPath(),
    )
    page.drawImage(image, {
      x: margin - tile.x * scale,
      y: top - imageHeight + tile.y * scale,
      width: imageWidth,
      height: imageHeight,
    })
    page.pushOperators(popGraphicsState())
  }
  return document.save()
}

if (!isMainThread && workerData?.task === workerTask) {
  try {
    const output = await encodePdf(new Uint8Array(workerData.bytes), workerData.geometry)
    parentPort.postMessage({ output }, [output.buffer])
  } catch (error) {
    parentPort.postMessage({
      code: error.code || 'EXPORT_FAILED',
      message: error.code === 'INVALID_EXPORT_PNG' ? error.message : '无法生成分页 PDF。请重试。'
    })
  }
}

export async function createPaginatedPdf(bytes) {
  const geometry = inspectPng(bytes)
  const input = Uint8Array.from(bytes)
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      execArgv: [],
      workerData: { task: workerTask, bytes: input.buffer, geometry },
      transferList: [input.buffer],
    })
    const timeout = setTimeout(() => {
      reject(Object.assign(new Error('A4 分页处理超时。请重试或选择整图一页。'), { code: 'EXPORT_TIMEOUT' }))
      void worker.terminate()
    }, 60_000)
    worker.once('message', ({ output, code, message }) => {
      clearTimeout(timeout)
      if (output) resolve(output)
      else reject(Object.assign(new Error(message), { code }))
    })
    worker.once('error', reject)
    worker.once('exit', () => {
      clearTimeout(timeout)
      reject(Object.assign(new Error('A4 分页处理已中止。请重试。'), { code: 'EXPORT_FAILED' }))
    })
  })
}
