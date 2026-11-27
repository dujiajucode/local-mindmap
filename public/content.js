import { safeImage, safeLink } from './document-data.js'

const formatting = [
  'background-color', 'color', 'direction', 'font-family', 'font-size', 'font-style', 'font-weight',
  'line-height', 'text-align', 'text-decoration', 'vertical-align', 'white-space'
]
const formulaFormatting = ['border-bottom-width', 'height', 'margin-left', 'margin-right', 'min-width', 'top', 'width']
const formulaClass = /^(?:katex(?:-[a-z-]+)?|mord|mop|mbin|mrel|mopen|mclose|mpunct|minner|mspace|base|strut|vlist(?:-[a-z]+)?|pstrut|sizing|reset-size\d+|size\d+|mtight|[a-z]+-line|[a-z]+-font|[a-z]+-sizing)$/
const richClass = /^(?:ql-(?:align|indent|direction|size|font|code-block|syntax|ui|formula)(?:-[a-z0-9-]+)?|language-[a-z0-9-]+)$/
const commonTags = ['a', 'b', 'blockquote', 'br', 'code', 'del', 'div', 'em', 'i', 'li', 'ol', 'p', 'pre',
  's', 'span', 'strike', 'strong', 'sub', 'sup', 'u', 'ul']
const mathTags = ['annotation', 'math', 'menclose', 'mfrac', 'mi', 'mmultiscripts', 'mn', 'mo', 'mover', 'mpadded',
  'mphantom', 'mprescripts', 'mroot', 'mrow', 'mspace', 'msqrt', 'mstyle', 'msub', 'msubsup', 'msup', 'mtable',
  'mtd', 'mtext', 'mtr', 'munder', 'munderover', 'none', 'semantics']
const attributes = ['aria-hidden', 'class', 'colspan', 'columnalign', 'columnspacing', 'data-value', 'dir', 'display',
  'encoding', 'fence', 'height', 'href', 'linethickness', 'lspace', 'mathbackground', 'mathcolor', 'mathsize', 'mathvariant',
  'maxsize', 'minsize', 'movablelimits', 'rowalign', 'rowspan', 'rowspacing', 'rspace', 'separator', 'stretchy',
  'style', 'symmetric', 'title', 'voffset', 'width', 'xmlns']

export function contentSanitizers(purifier) {
  purifier.addHook('uponSanitizeAttribute', (element, attribute) => {
    const formula = element.closest('.ql-formula') !== null
    if (attribute.attrName === 'href') {
      attribute.attrValue = safeLink(attribute.attrValue)
      attribute.keepAttr = Boolean(attribute.attrValue)
    }
    if (attribute.attrName === 'src') {
      attribute.attrValue = safeImage(attribute.attrValue)
      attribute.keepAttr = Boolean(attribute.attrValue)
    }
    if (attribute.attrName === 'target') {
      attribute.keepAttr = attribute.attrValue === '_blank'
    }
    if (attribute.attrName === 'data-value') {
      attribute.keepAttr = formula && element.classList.contains('ql-formula') && attribute.attrValue.length <= 4000
    }
    if (attribute.attrName === 'class') {
      attribute.attrValue = attribute.attrValue.split(/\s+/)
        .filter(name => richClass.test(name) || (formula && formulaClass.test(name))).join(' ')
      attribute.keepAttr = Boolean(attribute.attrValue)
    }
    if (attribute.attrName === 'style') {
      const properties = formula ? [...formatting, ...formulaFormatting] : formatting
      attribute.attrValue = properties.map(name => {
        const value = element.style?.getPropertyValue(name)
        return value && !/[\\()]/.test(value.replace(/^(?:rgb|rgba|hsl|hsla)\([\d.,% /+-]+\)$/i, ''))
          ? `${name}: ${value};` : ''
      }).filter(Boolean).join(' ')
      attribute.keepAttr = Boolean(attribute.attrValue)
    }
  })
  purifier.addHook('afterSanitizeAttributes', element => {
    if (element.hasAttribute('target')) element.setAttribute('rel', 'noopener noreferrer')
  })
  const options = { ALLOWED_ATTR: attributes, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false }
  return {
    rich: html => purifier.sanitize(html, { ...options, ALLOWED_TAGS: [...commonTags, ...mathTags] }),
    note: html => purifier.sanitize(html, {
      ...options, ALLOWED_ATTR: [...attributes, 'alt', 'rel', 'src', 'target'],
      ALLOWED_TAGS: [...commonTags, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'img',
        'table', 'tbody', 'td', 'th', 'thead', 'tr']
    })
  }
}
