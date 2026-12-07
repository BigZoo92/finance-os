// Minimal RESP2 client over node:net (no dependency): pipelined commands,
// replies resolved in order. Enough for FalkorDB GRAPH.* and Redis admin commands.
import { connect } from 'node:net'

const CRLF = '\r\n'

const encode = args => {
  let out = `*${args.length}${CRLF}`
  for (const arg of args) {
    const text = String(arg)
    out += `$${Buffer.byteLength(text)}${CRLF}${text}${CRLF}`
  }
  return out
}

export class RespError extends Error {}

// Returns { value, offset } for one complete reply starting at `offset`, or null.
const parseReply = (buf, offset) => {
  if (offset >= buf.length) return null
  const lineEnd = buf.indexOf(CRLF, offset)
  if (lineEnd < 0) return null
  const type = String.fromCharCode(buf[offset])
  const line = buf.toString('utf8', offset + 1, lineEnd)
  const next = lineEnd + 2
  switch (type) {
    case '+':
      return { value: line, offset: next }
    case '-':
      return { value: new RespError(line), offset: next }
    case ':':
      return { value: Number(line), offset: next }
    case '$': {
      const length = Number(line)
      if (length < 0) return { value: null, offset: next }
      if (buf.length < next + length + 2) return null
      return { value: buf.toString('utf8', next, next + length), offset: next + length + 2 }
    }
    case '*': {
      const count = Number(line)
      if (count < 0) return { value: null, offset: next }
      const items = []
      let cursor = next
      for (let i = 0; i < count; i += 1) {
        const item = parseReply(buf, cursor)
        if (!item) return null
        items.push(item.value)
        cursor = item.offset
      }
      return { value: items, offset: cursor }
    }
    default:
      throw new RespError(`Unsupported RESP type ${type}`)
  }
}

export class RespClient {
  constructor(socket) {
    this.socket = socket
    this.pending = []
    this.buffer = Buffer.alloc(0)
    this.closed = false
    socket.on('data', chunk => this.onData(chunk))
    const fail = error => this.failAll(error ?? new Error('connection closed'))
    socket.on('error', fail)
    socket.on('close', () => fail(new Error('connection closed')))
  }

  static connect(port, host = '127.0.0.1', timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const socket = connect({ port, host })
      const timer = setTimeout(() => {
        socket.destroy()
        reject(new Error(`connect timeout ${host}:${port}`))
      }, timeoutMs)
      socket.once('connect', () => {
        clearTimeout(timer)
        socket.setNoDelay(true)
        resolve(new RespClient(socket))
      })
      socket.once('error', error => {
        clearTimeout(timer)
        reject(error)
      })
    })
  }

  onData(chunk) {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    let offset = 0
    while (this.pending.length > 0) {
      const reply = parseReply(this.buffer, offset)
      if (!reply) break
      offset = reply.offset
      const { resolve, reject } = this.pending.shift()
      if (reply.value instanceof RespError) reject(reply.value)
      else resolve(reply.value)
    }
    this.buffer = offset >= this.buffer.length ? Buffer.alloc(0) : this.buffer.subarray(offset)
  }

  failAll(error) {
    this.closed = true
    for (const { reject } of this.pending.splice(0)) reject(error)
  }

  send(args) {
    if (this.closed) return Promise.reject(new Error('connection closed'))
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject })
      this.socket.write(encode(args))
    })
  }

  close() {
    this.closed = true
    this.socket.destroy()
  }
}
