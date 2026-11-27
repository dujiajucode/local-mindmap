function error(code, message) {
  return Object.assign(new Error(message), { code })
}

export function indexNodes(root) {
  const index = new Map()
  const walk = (node, ancestors) => {
    if (!node.data.uid || index.has(node.data.uid)) {
      throw error('INVALID_UID', '导图中存在无效或重复的节点 ID。')
    }
    index.set(node.data.uid, { node, ancestors })
    for (const child of node.children ?? []) walk(child, [...ancestors, node])
  }
  walk(root, [])
  return index
}

function plaintext(node, htmlToText) {
  return node.data.richText ? htmlToText(node.data.text) : node.data.text
}

export function describeNodes(index, htmlToText, query = '') {
  const search = query.toLocaleLowerCase()
  return [...index.values()].map(({ node, ancestors }) => {
    const title = plaintext(node, htmlToText)
    return {
      uid: node.data.uid,
      title,
      parentUid: ancestors.at(-1)?.data.uid ?? null,
      path: [...ancestors.map(ancestor => plaintext(ancestor, htmlToText)), title]
    }
  }).filter(node => !search || node.title.toLocaleLowerCase().includes(search))
}

export function applyOperations(root, operations, makeUid, formatText, richText) {
  const changes = []
  for (const operation of operations) {
    const index = indexNodes(root)
    const target = index.get(operation.uid)
    if (!target) throw error('NODE_NOT_FOUND', `找不到节点 ${operation.uid}。请重新搜索。`)
    const { node, ancestors } = target
    const parent = ancestors.at(-1)
    if (operation.type === 'add_child') {
      const uid = makeUid()
      const isRich = Boolean(richText)
      node.children ??= []
      node.children.push({
        data: { uid, text: formatText(operation.text, isRich), richText: isRich, expand: true, isActive: false },
        children: []
      })
      for (const ancestor of [...ancestors, node]) ancestor.data.expand = true
      changes.push({ type: operation.type, uid, parentUid: node.data.uid })
    } else if (operation.type === 'rename') {
      node.data.text = formatText(operation.text, node.data.richText)
      changes.push({ type: operation.type, uid: node.data.uid })
    } else if (operation.type === 'delete') {
      if (!parent) throw error('ROOT_NODE', '不能删除根节点。')
      parent.children.splice(parent.children.indexOf(node), 1)
      changes.push({ type: operation.type, uid: node.data.uid })
    } else if (operation.type === 'move') {
      if (!parent) throw error('ROOT_NODE', '不能移动根节点。')
      const destination = index.get(operation.parentUid)
      if (!destination) throw error('NODE_NOT_FOUND', '找不到目标分支。请重新搜索。')
      if (destination.node === node || destination.ancestors.includes(node)) {
        throw error('CYCLE', '不能把分支移到自身或其后代之下。')
      }
      parent.children.splice(parent.children.indexOf(node), 1)
      destination.node.children ??= []
      const position = operation.index ?? destination.node.children.length
      if (position > destination.node.children.length) throw error('INVALID_INDEX', '移动位置超出了目标分支的子节点范围。')
      destination.node.children.splice(position, 0, node)
      for (const ancestor of [...destination.ancestors, destination.node]) ancestor.data.expand = true
      changes.push({ type: operation.type, uid: node.data.uid, parentUid: destination.node.data.uid })
    } else {
      throw error('INVALID_OPERATION', '未知的节点操作。')
    }
  }
  return changes
}
