import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { agentRequest, connection } from './lib/connection.mjs'

const server = new McpServer({ name: 'local-mindmap', version: '0.1.0' })
const desktop = process.argv.slice(2).includes('--desktop')
const documentId = z.string().uuid().describe('ID returned by list_open_documents')
const uid = z.string().min(1).max(1024)
const text = z.string().trim().min(1).max(4000)
const limit = z.number().int().min(1).max(1000).optional()
const operation = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add_child'), uid, text }),
  z.object({ type: z.literal('rename'), uid, text }),
  z.object({ type: z.literal('move'), uid, parentUid: uid, index: z.number().int().nonnegative().optional() }),
  z.object({ type: z.literal('delete'), uid })
])

async function request(action, input) {
  if (!desktop) return agentRequest(action, input)
  try {
    const target = await connection()
    if (target.owner !== 'desktop') throw Object.assign(new Error(), { code: 'EDITOR_UNAVAILABLE' })
    return await agentRequest(action, input, target, { owner: 'desktop' })
  } catch (error) {
    if (error.code === 'EDITOR_UNAVAILABLE') {
      throw Object.assign(new Error('请先打开本机思维导图桌面客户端。'), { code: 'DESKTOP_NOT_RUNNING' })
    }
    throw error
  }
}

function register(name, description, action, inputSchema, annotations, mapInput = input => input) {
  server.registerTool(name, { description, inputSchema, annotations }, async input => {
    try {
      const result = await request(action, mapInput(input))
      return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code: error.code, message: error.message }) }] }
    }
  })
}

register('list_open_documents', 'List the live local mind maps. Use the name and path to select the user’s intended document.', 'list', {}, { readOnlyHint: true })
register('read_document', 'Read node IDs, titles, full branch paths and the current revision from an open mind map. The default limit is 100.', 'read',
  { documentId, limit }, { readOnlyHint: true })
register('find_nodes', 'Find nodes by title substring, including folded branches. Use the full branch path to resolve matches before writing.', 'find',
  { documentId, query: text, limit }, { readOnlyHint: true })
register('add_child', 'Add one child to a specifically identified parent in an open canvas. Use the current revision from read_document or find_nodes. This is undoable and leaves saving to the user.', 'apply',
  { documentId, revision: z.string().min(1).max(128), parentUid: uid, text },
  { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  ({ documentId, revision, parentUid, text }) => ({
    documentId, revision, operations: [{ type: 'add_child', uid: parentUid, text }]
  }))
register('apply_node_operations', 'Update an open canvas in one undoable step. Use the document ID, exact revision and node IDs from a recent read. For add_child, uid is the parent. For move, index is the zero-based insertion position after removal. Save is handled in the editor. On a conflict, read again before deciding whether to retry.', 'apply',
  { documentId, revision: z.string().min(1).max(128), operations: z.array(operation).min(1).max(50) },
  { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false })

await server.connect(new StdioServerTransport())
