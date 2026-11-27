import DOMPurify from '/dependencies/dompurify.mjs'
import katex from '/dependencies/katex.mjs'
import { contentSanitizers } from './content.js'
import { maximumDocumentBytes, safeLink, sanitizeDocument } from './document-data.js'

const { rich, note } = contentSanitizers(DOMPurify)
const formulaOptions = options => ({ ...options, trust: false, maxExpand: 1000, maxSize: 20 })

export function cleanDocument(value) {
  return sanitizeDocument(value, rich)
}

function title(target, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'title')
  element.textContent = text
  target.prepend(element)
}

function lines(target, values) {
  target.replaceChildren()
  for (const [index, text] of values.entries()) {
    if (index) target.append(document.createElement('br'))
    target.append(text)
  }
}

function clipboard(text) {
  if (text.length > maximumDocumentBytes || new Blob([text]).size > maximumDocumentBytes) return ''
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return text
  }
  if (!value?.simpleMindMap) return text
  try {
    const children = Array.isArray(value.data) ? value.data : [value.data]
    cleanDocument({ data: { text: '' }, children })
    return { simpleMindMap: true, data: children }
  } catch {
    return ''
  }
}

window.localMindmapContent = Object.freeze({
  rich, note, safeLink, title, lines, clipboard, cleanDocument, maximumDocumentBytes,
  katex: {
    render: (text, target, options) => katex.render(text.slice(0, 4000), target, formulaOptions(options)),
    renderToString: (text, options) => {
      if (text.length > 4000) throw new Error('公式过长。')
      return katex.renderToString(text, formulaOptions(options))
    }
  }
})
