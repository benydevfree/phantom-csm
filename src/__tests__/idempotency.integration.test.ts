// Vrais PostgreSQL et RabbitMQ, après migration.
// Lancer : INTEGRATION=1 DATABASE_URL=… RABBITMQ_URL=… npx vitest run integration
import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import amqp from 'amqplib'
import { describe, it, expect, afterAll } from 'vitest'
import { db } from '../db'
import { publish, subscribe } from '../rabbitmq'
import { runOnce } from '../idempotency'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const effects = async (runId: string) =>
  (await db.query('SELECT COUNT(*)::int AS n FROM demo_effects WHERE run_id = $1', [runId])).rows[0].n
const insert = (runId: string) => async (client: any) => {
  await client.query('INSERT INTO demo_effects (run_id) VALUES ($1)', [runId])
}

describe.skipIf(!process.env.INTEGRATION)('file sans double traitement', () => {
  afterAll(() => db.end())

  it('deux livraisons simultanées produisent un seul effet', async () => {
    const id = randomUUID()
    const slow = async (client: any) => { await insert(id)(client); await wait(300) }

    const results = await Promise.all([runOnce('q.it', id, slow), runOnce('q.it', id, slow)])

    expect(results.sort()).toEqual(['duplicate', 'processed'])
    expect(await effects(id)).toBe(1)
  })

  it('un worker tué en cours de traitement : message relivré, un seul effet', async () => {
    const id = randomUUID()
    const queue = `q.it.kill.${id}`
    const script = `
      import { subscribe } from './src/rabbitmq'
      subscribe('${queue}', '${queue}', async (data, client) => {
        await client.query('INSERT INTO demo_effects (run_id) VALUES ($1)', [data.id])
        console.log('en cours')
        await new Promise((r) => setTimeout(r, 60000))
      }).then(() => console.log('prêt'))`
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script])
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    const seen = async (word: string) => { while (!out.includes(word)) await wait(100) }

    await seen('prêt')
    await publish(queue, { id }, id)
    await seen('en cours')
    child.kill('SIGKILL')
    expect(await effects(id)).toBe(0)

    await subscribe(queue, queue, async (_data, client) => insert(id)(client))
    await wait(3000)

    expect(await effects(id)).toBe(1)
  }, 30000)

  it('après 3 échecs, le message est dans la file d’erreurs', async () => {
    const id = randomUUID()
    const queue = `q.it.fail.${id}`
    let attempts = 0
    await subscribe(queue, queue, async () => { attempts++; throw new Error('boom') })
    await publish(queue, { id }, id)
    await wait(3000)

    const connection = await amqp.connect(process.env.RABBITMQ_URL!)
    const channel = await connection.createChannel()
    const { messageCount } = await channel.checkQueue(`${queue}.errors`)
    await connection.close()

    expect(attempts).toBe(3)
    expect(messageCount).toBe(1)
  }, 15000)
})
