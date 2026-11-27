import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'

export const stateDirectory = process.env.MINDMAP_STATE_DIR || join(homedir(), '.local-mindmap')
export const connectionPath = join(stateDirectory, 'connection.json')

export function parseConnection(source) {
  try {
    const value = JSON.parse(source)
    if (Number.isInteger(value?.port) && value.port > 0 && value.port <= 65535 &&
        typeof value.token === 'string' && /^[a-f0-9]{64}$/.test(value.token)) return value
  } catch {}
  return null
}

export async function connection() {
  let source
  try {
    source = await readFile(connectionPath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error('请先打开本机思维导图编辑器。'), { code: 'EDITOR_UNAVAILABLE' })
    throw error
  }
  const target = parseConnection(source)
  if (!target) throw Object.assign(new Error('本机思维导图连接信息无效。请重新打开编辑器。'), { code: 'EDITOR_UNAVAILABLE' })
  return target
}

export async function agentRequest(action, data = {}, target, { owner } = {}) {
  const { port, token } = target ?? await connection()
  let response
  try {
    response = await fetch(`http://127.0.0.1:${port}/agent/${action}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(owner ? { 'X-Mindmap-Owner': owner } : {})
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(9000)
    })
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('编辑器未及时响应，请先重新读取文档确认操作结果。', { cause: error })
    throw Object.assign(new Error('无法连接本机思维导图编辑器，请先打开它。', { cause: error }), { code: 'EDITOR_UNAVAILABLE' })
  }
  if (owner && response.headers.get('X-Mindmap-Owner') !== owner) {
    await response.body?.cancel()
    throw Object.assign(new Error('本机思维导图服务类型不匹配。'), { code: 'EDITOR_UNAVAILABLE' })
  }
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.message), { code: result.code })
  return result
}
