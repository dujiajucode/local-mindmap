import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const project = fileURLToPath(new URL('../', import.meta.url))
const child = spawn(electron, [project, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, LOCAL_MINDMAP_NODE: process.execPath }
})

child.once('error', error => {
  console.error(`无法启动桌面应用。${error.message}`)
  process.exitCode = 1
})
child.once('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1)
})
