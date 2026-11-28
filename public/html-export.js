import { bitmapType, failure, safeImage, safeLink } from './document-data.js'

const maximumHtmlBytes = 128 * 1024 * 1024
const imagePrefix = /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif));base64,/i
const imageHeaderCharacters = Math.ceil(128 / 3) * 4
const stylesheet = `
:root {
  color-scheme: light dark;
  --page: #f6f6fb;
  --surface: #fff;
  --text: #252536;
  --muted: #535468;
  --accent: #4949b0;
  --tint: #ededff;
  --line: #bbbdd1;
  color: var(--text);
  background: var(--page);
  font: 16px/1.55 -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
}

@media (prefers-color-scheme: dark) {
  :root {
    --page: #171820;
    --surface: #232531;
    --text: #f0f0f6;
    --muted: #bbbdd1;
    --accent: #bebeff;
    --tint: #30314d;
    --line: #676a84;
  }
}

body { margin: 0; }

main {
  max-inline-size: 68rem;
  margin-inline: auto;
  padding: clamp(1rem, 4vw, 3rem);
  overflow-x: auto;
}

.tree {
  --indent: clamp(.6rem, 2vw, 1.15rem);
  margin: 0;
  padding: 0;
  list-style: none;
}

.tree .tree {
  min-inline-size: min(12rem, 60vw);
  margin: .5rem 0 .65rem .5rem;
  padding-inline-start: var(--indent);
  border-inline-start: 1px solid var(--line);
}

.tree .tree > li {
  position: relative;
  margin-block: .45rem;
}

.tree .tree > li::before {
  position: absolute;
  inset-block-start: 1.2rem;
  inset-inline-end: 100%;
  inline-size: var(--indent);
  border-block-start: 1px solid var(--line);
  content: "";
}

.node-label {
  box-sizing: border-box;
  inline-size: fit-content;
  max-inline-size: 100%;
  margin: 0;
  padding: .5rem .75rem;
  border: 1px solid var(--line);
  border-radius: .65rem;
  background: var(--surface);
  font-weight: 600;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

summary.node-label { cursor: pointer; }
summary.node-label:hover { border-color: var(--accent); }
summary.node-label::marker { color: var(--accent); }
:is(summary, a):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

.root > details > summary, .root > h1 {
  padding: .55rem .9rem;
  border-color: transparent;
  background: var(--tint);
  color: var(--accent);
  font-size: clamp(1.25rem, 2.9vw, 1.75rem);
}

summary > h1 { display: inline; font: inherit; }

.node-content {
  max-inline-size: 62ch;
  margin: .45rem 0 .5rem;
  padding: .1rem .75rem .35rem;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.node-content img {
  display: block;
  max-inline-size: min(100%, 36rem);
  max-block-size: 24rem;
  margin: .35rem 0;
  border-radius: .5rem;
  object-fit: contain;
}

.node-content p { margin: .35rem 0; white-space: pre-wrap; }
.node-content a { color: var(--accent); }
`

function embeddedBitmap(reference) {
  if (typeof reference !== 'string') return ''
  const prefix = imagePrefix.exec(reference)
  if (!prefix) return ''
  try {
    const start = prefix[0].length
    const decoded = atob(reference.slice(start, start + imageHeaderCharacters))
    const bytes = Uint8Array.from(decoded.slice(0, 128), character => character.charCodeAt(0))
    return bitmapType(bytes) === prefix[1].toLowerCase() ? safeImage(reference) : ''
  } catch {
    return ''
  }
}

export async function createHtmlExport(root, titleOf) {
  const labelFor = node => {
    const title = titleOf(node)
    return title.trim() ? title : '空白节点'
  }
  const rootLabel = labelFor(root)
  const output = document.implementation.createHTMLDocument()
  const header = '<!doctype html>\n'
  const imageMap = root.data.imgMap ?? {}
  let size = 0
  let nodeCount = 0
  let branchCount = 0

  function element(tag, className, text) {
    const target = output.createElement(tag)
    if (className) target.className = className
    if (text) target.textContent = text
    return target
  }

  function accountFor(source) {
    size += new Blob([source]).size
    if (size > maximumHtmlBytes) throw failure('TOO_LARGE', '生成的 HTML 文件超过 128 MiB。请减少导图内容后重试。')
  }

  function nodeContent(data) {
    const reference = typeof data.image === 'string' && Object.hasOwn(imageMap, data.image)
      ? imageMap[data.image] : data.image
    const image = embeddedBitmap(reference)
    const link = safeLink(data.hyperlink, false)
    const note = typeof data.note === 'string' ? data.note : ''
    if (!image && !link && !note) return
    const content = element('div', 'node-content')
    if (image) {
      const bitmap = element('img')
      bitmap.alt = typeof data.imageTitle === 'string' && data.imageTitle ? data.imageTitle : '节点图片'
      bitmap.loading = 'lazy'
      bitmap.decoding = 'async'
      bitmap.src = image
      content.append(bitmap)
    }
    if (note) content.append(element('p', 'node-note', note))
    if (link) {
      const label = typeof data.hyperlinkTitle === 'string' && data.hyperlinkTitle.trim() ? data.hyperlinkTitle : link
      const anchor = element('a', '', label)
      anchor.href = link
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      content.append(anchor)
    }
    return content
  }

  function appendNode(node, list, isRoot = false) {
    nodeCount += 1
    const { data, children } = node
    const label = isRoot ? rootLabel : labelFor(node)
    const item = element('li', isRoot ? 'root' : '')
    const branch = children?.length ? element('details') : null
    if (branch) {
      branchCount += 1
      branch.open = data.expand !== false
      const summary = element('summary', 'node-label', isRoot ? '' : label)
      if (isRoot) summary.append(element('h1', '', label))
      branch.append(summary)
      item.append(branch)
    } else {
      item.append(element(isRoot ? 'h1' : 'p', 'node-label', label))
    }
    const container = branch ?? item
    const content = nodeContent(data)
    if (content) container.append(content)
    accountFor(item.outerHTML)
    list.append(item)
    if (branch) {
      const descendants = element('ul', 'tree')
      accountFor(descendants.outerHTML)
      branch.append(descendants)
      for (const child of children) appendNode(child, descendants)
    }
  }

  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stylesheet))
  const encodedHash = btoa(String.fromCharCode(...new Uint8Array(hash)))
  const charset = element('meta')
  charset.setAttribute('charset', 'utf-8')
  const policy = element('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = `default-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'sha256-${encodedHash}'`
  const viewport = element('meta')
  viewport.name = 'viewport'
  viewport.content = 'width=device-width, initial-scale=1'
  const referrer = element('meta')
  referrer.name = 'referrer'
  referrer.content = 'no-referrer'
  output.documentElement.lang = 'zh-CN'
  output.head.append(charset, policy, viewport, referrer, element('title', '', rootLabel), element('style', '', stylesheet))

  const main = element('main')
  const tree = element('ul', 'tree')
  main.append(tree)
  output.body.append(main)
  accountFor(`${header}${output.documentElement.outerHTML}\n`)
  appendNode(root, tree, true)
  return { html: `${header}${output.documentElement.outerHTML}\n`, nodeCount, branchCount }
}
