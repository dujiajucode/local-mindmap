const { fork } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { dirname } = require('node:path')

function startService(node, entry, onExit) {
  const child = fork(entry, ['--desktop'], {
    execPath: node,
    execArgv: [],
    cwd: dirname(entry),
    stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  })
  const pending = new Map()
  const ready = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const unavailable = Object.assign(new Error('本机服务的连接已断开。'), { code: 'DISCONNECTED' })
  let started = false

  const timer = setTimeout(() => {
    ready.reject(new Error('等待本机服务启动超时。'))
    child.kill('SIGTERM')
  }, 25_000)

  function disconnect(error) {
    clearTimeout(timer)
    ready.reject(error)
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }

  child.on('message', message => {
    if (message.type === 'ready') {
      started = true
      clearTimeout(timer)
      ready.resolve(message.origin)
    } else if (message.type === 'startup-error') {
      disconnect(Object.assign(new Error(message.error.message), { code: message.error.code }))
    } else if (message.type === 'response') {
      const request = pending.get(message.requestId)
      if (!request) return
      pending.delete(message.requestId)
      if (message.error) request.reject(Object.assign(new Error(message.error.message), { code: message.error.code }))
      else request.resolve(message.result)
    }
  })
  child.on('error', disconnect)
  child.once('disconnect', () => disconnect(unavailable))
  child.once('close', () => {
    disconnect(unavailable)
    closed.resolve()
    if (started) onExit()
  })

  function request(action, input) {
    if (!child.connected) return Promise.reject(unavailable)
    const requestId = randomUUID()
    const response = Promise.withResolvers()
    pending.set(requestId, response)
    child.send({ requestId, action, input }, error => {
      if (error && pending.delete(requestId)) response.reject(error)
    })
    return response.promise
  }

  async function stop() {
    try {
      if (child.connected) await request('shutdown', {})
    } finally {
      await closed.promise
    }
  }

  return { ready: ready.promise, request, stop, get connected() { return child.connected } }
}

module.exports = { startService }
