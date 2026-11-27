import assert from 'node:assert/strict'
import test from 'node:test'
import { applyOperations, describeNodes, indexNodes } from '../public/tree.js'

test('finds folded nodes and preserves IDs and branch data through add, rename, move and delete', () => {
  const tree = {
    data: { uid: 'root', text: '计划' },
    children: [
      { data: { uid: 'parent', text: '发布', expand: false }, children: [
        { data: { uid: 'target', text: '检查项', note: '备注' }, children: [] }
      ] },
      { data: { uid: 'destination', text: '已完成' }, children: [] }
    ]
  }
  assert.deepEqual(describeNodes(indexNodes(tree), String, '检查')[0].path, ['计划', '发布', '检查项'])
  const changes = applyOperations(tree, [
    { type: 'add_child', uid: 'target', text: '安装包' },
    { type: 'rename', uid: 'target', text: '复核项' },
    { type: 'move', uid: 'target', parentUid: 'destination', index: 0 },
    { type: 'delete', uid: 'parent' }
  ], () => 'child', String, false)
  assert.deepEqual(changes.map(change => change.uid), ['child', 'target', 'target', 'parent'])
  const index = indexNodes(tree)
  assert.equal(index.get('target').node.data.note, '备注')
  assert.deepEqual(describeNodes(index, String, '安装包')[0].path, ['计划', '已完成', '复核项', '安装包'])
  assert.throws(() => applyOperations(tree, [
    { type: 'move', uid: 'destination', parentUid: 'child' }
  ]), { code: 'CYCLE' })
})
