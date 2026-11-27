import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import { failure, parseDocument, readTextFile } from './documents.mjs'

const templates = new Map([
  ['blank', ['中心主题', []]],
  ['blank-rich', ['<p>中心主题</p>', [], true]],
  ['project', ['项目计划', ['目标', '里程碑', '分工', '风险']]],
  ['meeting', ['会议纪要', ['议题', '讨论要点', '已定事项', '行动项']]],
  ['study', ['学习笔记', ['学习目标', '核心概念', '练习', '复习']]]
])

function node(text, children = []) {
  return { data: { uid: randomUUID(), text, expand: true }, children }
}

function mindMap(root) {
  return {
    layout: 'logicalStructure',
    theme: {
      template: 'default',
      config: {
        backgroundColor: '#f8f9fc',
        lineColor: '#7c8bb5',
        lineWidth: 2,
        root: { fillColor: '#4056a1', color: '#ffffff', borderWidth: 0, borderRadius: 9, fontSize: 23 },
        second: { fillColor: '#e7ecfb', color: '#24356c', borderWidth: 0, borderRadius: 7, fontSize: 15 },
        node: { color: '#27324a', fontSize: 14 }
      }
    },
    root
  }
}

export function createTemplate(template = 'blank') {
  const entry = templates.get(template)
  if (!entry) throw failure('INVALID_TEMPLATE', '请选择一个内置导图模板。')
  const [title, branches, richText] = entry
  const root = node(title, branches.map(text => node(text)))
  if (richText) root.data.richText = true
  return { wrapped: true, value: mindMap(root) }
}

function addNote(node, lines) {
  while (lines.length && !lines.at(-1).trim()) lines.pop()
  if (lines.length) node.data.note = [node.data.note, lines.join('\n')].filter(Boolean).join('\n\n')
}

function headingOf(line) {
  const match = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/.exec(line)
  if (match) return { level: match[1].length, text: match[2].replace(/\s+#+$/, '').trim() }
}

function indentation(text) {
  let width = 0
  for (const character of text) width += character === '\t' ? 4 - width % 4 : 1
  return width
}

function markdownTree(source, title) {
  const root = node(title)
  const headings = [{ level: 0, node: root }]
  const list = []
  const notes = []
  let fence
  let first = true

  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n|\r/)) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence || delimiter) {
      notes.push(line)
      if (!fence) fence = delimiter[1]
      else if (delimiter && delimiter[1][0] === fence[0] &&
        delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = undefined
      first = false
      continue
    }
    if (!line.trim()) {
      if (notes.length) notes.push(line)
      continue
    }
    const heading = headingOf(line)
    const item = /^([ \t]*)(?:[-+*]|\d{1,9}[.)])[ \t]+(.+)$/.exec(line)
    if (heading || item) {
      addNote(list.at(-1)?.node ?? headings.at(-1).node, notes.splice(0))
      if (heading) {
        list.length = 0
        while (headings.length > 1 && headings.at(-1).level >= heading.level) headings.pop()
        if (first && heading.level === 1) root.data.text = heading.text
        else {
          const child = node(heading.text)
          headings.at(-1).node.children.push(child)
          headings.push({ level: heading.level, node: child })
        }
      } else {
        const depth = indentation(item[1])
        while (list.length && list.at(-1).depth >= depth) list.pop()
        const child = node(item[2].trim())
        const parent = list.at(-1)?.node ?? headings.at(-1).node
        parent.children.push(child)
        list.push({ depth, node: child })
        if (list.length > 122) throw failure('TOO_LARGE', 'Markdown 的列表嵌套过深。')
      }
    } else {
      notes.push(line)
    }
    first = false
  }
  addNote(list.at(-1)?.node ?? headings.at(-1).node, notes)
  return root
}

export async function importMarkdown(path) {
  const extension = extname(path).toLowerCase()
  if (extension !== '.md' && extension !== '.markdown') throw failure('INVALID_FILE', '请选择 Markdown 文件。')
  const source = await readTextFile(path)
  if (!source.trim()) throw failure('INVALID_FILE', '这份 Markdown 文件没有内容。')
  const title = basename(path, extname(path))
  return parseDocument(JSON.stringify(mindMap(markdownTree(source, title))))
}
