import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { createHtmlExport } from '../public/html-export.js'

const authoring = new JSDOM()
globalThis.document = authoring.window.document
after(() => authoring.window.close())

const titleOf = node => node.data.text
const bitmap = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=='

test('HTML export keeps all descendants and their initial native disclosure state', async () => {
  const root = {
    data: { text: '项目计划' },
    children: [
      { data: { text: '里程碑', expand: false }, children: [{ data: { text: '发布准备' } }] },
      { data: { text: '每日记录', expand: true }, children: [{ data: { text: ' \n ' } }] }
    ]
  }
  const { html, nodeCount, branchCount } = await createHtmlExport(root, titleOf)
  const { window } = new JSDOM(html)
  try {
    const { document } = window
    const [central, closed, expanded] = document.querySelectorAll('main details')
    assert.deepEqual([nodeCount, branchCount], [5, 3])
    assert.equal(document.title, '项目计划')
    assert.equal(document.querySelector('summary > h1').textContent, '项目计划')
    assert.deepEqual([central.open, closed.open, expanded.open], [true, false, true])
    assert.equal(closed.querySelector('summary').textContent, '里程碑')
    assert.equal(closed.querySelector('p').textContent, '发布准备')
    assert.equal(expanded.querySelector('p').textContent, '空白节点')
    closed.querySelector('summary').click()
    assert.equal(closed.open, true)
    closed.querySelector('summary').click()
    assert.equal(closed.open, false)
  } finally {
    window.close()
  }
})

test('HTML export emits literal text and permits only approved URL and style contexts', async () => {
  const markup = '</title></summary><script>exportProbe()</script><img src=x onerror="exportProbe()">& 中文'
  const note = '<svg onload="exportProbe()"><foreignObject>备注</foreignObject></svg>\nMarkdown **备注**'
  const link = 'https://example.test/a?label=%22&format=html'
  const root = {
    data: {
      text: markup,
      richText: true,
      uid: 'private-node-id',
      note,
      image: 'saved-bitmap',
      imgMap: { 'saved-bitmap': bitmap, 'external-image': 'https://example.test/pixel.png' },
      imageTitle: markup,
      hyperlink: link,
      hyperlinkTitle: markup,
      attachmentUrl: 'file:///private/example.txt',
      style: 'background-image: url(https://example.test/style.png)'
    },
    children: [
      { data: { text: '位图', image: bitmap } },
      { data: { text: '外链图片', image: 'external-image', hyperlink: 'java\nscript:0' } },
      { data: { text: 'SVG', image: 'data:image/svg+xml;base64,PHN2Zy8+', hyperlink: 'data:text/html,no' } },
      { data: { text: '错误 MIME 的 SVG', image: `data:image/png;base64,${btoa('<svg onload="exportProbe()"/>')}` } },
      { data: { text: '错误 MIME 的 HTML', image: `data:image/jpeg;base64,${btoa('<script>exportProbe()</script>')}` } },
      { data: { text: '错误 MIME 的 PNG', image: bitmap.replace('image/png', 'image/gif') } },
      { data: { text: '本机文件', image: '/dist/img/local.png', hyperlink: 'file:///private/local.png' } },
      { data: { text: '其他链接', image: 'file:///private/local.png', hyperlink: '//example.test/relative' } },
      { data: { text: '邮箱', hyperlink: 'mailto:example@example.test' } },
      { data: { text: '含凭证网址', hyperlink: 'https://user:password@example.test/' } }
    ]
  }
  const { html } = await createHtmlExport(root, titleOf)
  const { window } = new JSDOM(html)
  try {
    const { document } = window
    const [charset, policy] = document.head.children
    assert.equal(charset.getAttribute('charset'), 'utf-8')
    assert.equal(policy.httpEquiv, 'Content-Security-Policy')
    const style = document.querySelector('style').textContent
    const hash = createHash('sha256').update(style, 'utf8').digest('base64')
    assert.equal(policy.content, `default-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'sha256-${hash}'`)
    assert.equal(document.title, markup)
    assert.equal(document.querySelector('summary').textContent, markup)
    assert.equal(document.querySelector('.node-note').textContent, note)
    const images = [...document.querySelectorAll('img')]
    assert.deepEqual(images.map(image => image.getAttribute('src')), [bitmap, bitmap])
    assert.equal(images[0].alt, markup)
    const anchors = document.querySelectorAll('a')
    assert.equal(anchors.length, 1)
    assert.equal(anchors[0].getAttribute('href'), link)
    assert.equal(anchors[0].textContent, markup)
    assert.equal(anchors[0].target, '_blank')
    assert.equal(anchors[0].rel, 'noopener noreferrer')
    assert.equal(document.querySelector('script, iframe, svg, object, embed, base, form, link, [style], [onerror], [onload]'), null)
    assert.doesNotMatch(html, /private-node-id|file:\/\/\/private|example\.test\/(?:pixel|style)\.png/)
  } finally {
    window.close()
  }
})
