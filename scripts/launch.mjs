import { spawn } from 'node:child_process'
import { mkdir, open as openFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import openBrowser from 'open'
import { agentRequest, connection, stateDirectory } from '../lib/connection.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const directoryIndex = args.indexOf('--root')
if (directoryIndex !== -1 && !args[directoryIndex + 1]) throw new Error('--root 后需要目录路径。')
const directory = directoryIndex === -1 ? null : resolve(args.splice(directoryIndex, 2)[1])
if (args.length > 1) throw new Error('用法：npm run web -- --root "<目录>" 或 npm run open -- "<文件.smm>"')
const file = args[0] ? resolve(args[0]) : null

async function activeService() {
  const target = await connection().catch(() => null)
  if (!target) return null
  const status = await agentRequest('status', {}, target).catch(() => null)
  if (status?.owner === 'desktop') throw new Error('桌面客户端正在运行。请在客户端中打开文件。')
  return status ? { target, status } : null
}

let active = await activeService()
if (!active) {
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 })
  const logPath = join(stateDirectory, 'server.log')
  const log = await openFile(logPath, 'a', 0o600)
  try {
    const child = spawn(process.execPath, [join(project, 'server.mjs'), directory ?? join(project, 'examples')], {
      detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd]
    })
    child.unref()
  } finally {
    await log.close()
  }
  for (let attempt = 0; attempt < 40 && !active; attempt += 1) {
    await delay(125)
    active = await activeService()
  }
  if (!active) throw new Error(`启动失败。请确认已运行 npm run setup，并检查日志 ${logPath}。`)
}

const { target, status } = active
if (!status.browserLogin) throw new Error('旧版服务仍在运行。请先保存并关闭打开的导图，停止旧服务后再打开。')
if (directory) await agentRequest('workspace', { path: directory }, target)
const { url } = await agentRequest('browser', { path: file }, target)
if (process.env.MINDMAP_NO_BROWSER) console.log(url)
else await openBrowser(url)
