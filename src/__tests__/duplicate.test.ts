import { vi, describe, it, expect } from 'vitest'

const channel = vi.hoisted(() => ({
  assertExchange: vi.fn(), assertQueue: vi.fn(), bindQueue: vi.fn(), consume: vi.fn(),
  ack: vi.fn(), prefetch: vi.fn(), sendToQueue: vi.fn(), waitForConfirms: vi.fn(),
}))
const claimed = vi.hoisted(() => new Set<string>())

vi.mock('amqplib', () => ({
  default: { connect: vi.fn(async () => ({ createChannel: async () => channel, createConfirmChannel: async () => channel })) },
}))
vi.mock('../logger', () => ({ logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }))
vi.mock('../idempotency', () => ({
  runOnce: vi.fn(async (_q: string, id: string, fn: (c: unknown) => Promise<void>) => {
    if (claimed.has(id)) return 'duplicate'
    claimed.add(id)
    await fn({})
    return 'processed'
  }),
}))

import { subscribe } from '../rabbitmq'

describe('même message livré deux fois', () => {
  it('ne lance le traitement qu’une fois et acquitte les deux livraisons', async () => {
    const handler = vi.fn()
    await subscribe('demo.requested', 'q.demo', handler)
    const deliver = channel.consume.mock.calls[0][1]
    const msg = { content: Buffer.from('{}'), properties: { messageId: 'm-1', headers: {} } }

    await deliver(msg)
    await deliver(msg)

    expect(handler).toHaveBeenCalledTimes(1)
    expect(channel.ack).toHaveBeenCalledTimes(2)
  })
})
