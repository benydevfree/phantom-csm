import amqp from 'amqplib'
import { randomUUID } from 'crypto'
import type { PoolClient } from 'pg'
import { runOnce } from './idempotency'
import { logger } from './logger'

const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://phantom:phantom@localhost:5672'
const MAX_ATTEMPTS = 3

const log = logger.child({ component: 'rabbitmq' })

export type Handler = (data: any, client: PoolClient) => Promise<void>

async function getChannel() {
  const connection = await amqp.connect(RABBITMQ_URL)
  const channel = await connection.createConfirmChannel()
  await channel.assertExchange('automation', 'topic', { durable: true })
  return { connection, channel }
}

export async function publish(routingKey: string, message: object, messageId: string = randomUUID()) {
  const { connection, channel } = await getChannel()
  channel.publish('automation', routingKey, Buffer.from(JSON.stringify(message)), { persistent: true, messageId })
  await channel.waitForConfirms()
  await channel.close()
  await connection.close()
  return messageId
}

export async function subscribe(routingKey: string, queueName: string, handler: Handler) {
  const { channel } = await getChannel()
  const errorQueue = `${queueName}.errors`
  await channel.assertQueue(queueName, { durable: true })
  await channel.assertQueue(errorQueue, { durable: true })
  await channel.bindQueue(queueName, 'automation', routingKey)
  await channel.prefetch(5)

  channel.consume(queueName, async (msg) => {
    if (!msg) return
    const { messageId } = msg.properties
    const attempt = Number(msg.properties.headers?.['x-attempts'] ?? 0) + 1
    try {
      const data = JSON.parse(msg.content.toString())
      // Un message sans identifiant (publié avant ce code) reçoit une clé à usage unique.
      const result = await runOnce(queueName, messageId ?? randomUUID(), (client) => handler(data, client))
      if (result === 'duplicate') log.info({ queue: queueName, messageId }, 'Doublon ignoré')
    } catch (err) {
      const dead = attempt >= MAX_ATTEMPTS
      log.error({ err, queue: queueName, messageId, attempt, dead }, 'Traitement en échec')
      // On renvoie une copie avant d'acquitter : un arrêt entre les deux ne perd rien.
      channel.sendToQueue(dead ? errorQueue : queueName, msg.content, {
        persistent: true,
        messageId,
        headers: { 'x-attempts': attempt },
      })
      await channel.waitForConfirms()
    }
    channel.ack(msg)
  })
}
