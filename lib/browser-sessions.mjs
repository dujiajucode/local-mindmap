import { randomBytes } from 'node:crypto'

const ticketLifetime = 60_000
const maximumTickets = 64
const credential = () => randomBytes(32).toString('hex')

export function browserSessions(now = Date.now) {
  const session = credential()
  const tickets = new Map()

  return {
    issue(path) {
      const issued = now()
      for (const [key, ticket] of tickets) {
        if (ticket.expires <= issued) tickets.delete(key)
      }
      if (tickets.size === maximumTickets) tickets.delete(tickets.keys().next().value)
      const key = credential()
      tickets.set(key, { path, expires: issued + ticketLifetime })
      return key
    },
    exchange(key) {
      const ticket = tickets.get(key)
      tickets.delete(key)
      if (!ticket || ticket.expires <= now()) return null
      return { path: ticket.path, session }
    },
    accepts(value) {
      return value === session
    }
  }
}
