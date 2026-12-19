import 'dotenv/config'
import { randomUUID } from 'crypto'
import { publish } from './rabbitmq'
import { db } from './db'

// Publie deux fois le même message, puis lit ce que le worker hébergé en a fait.
async function main() {
  const runId = randomUUID()
  await publish('demo.requested', { runId }, runId)
  await publish('demo.requested', { runId }, runId)
  console.log(`2 livraisons publiées avec l'identifiant ${runId}`)

  let effects = 0
  let duplicates = 0
  for (let i = 0; i < 30 && !(effects > 0 && duplicates > 0); i++) {
    await new Promise((r) => setTimeout(r, 1000))
    const e = await db.query('SELECT COUNT(*)::int AS n FROM demo_effects WHERE run_id = $1', [runId])
    const d = await db.query('SELECT duplicates FROM processed_messages WHERE message_id = $1', [runId])
    effects = e.rows[0].n
    duplicates = d.rows[0]?.duplicates ?? 0
  }
  await db.end()

  console.log(`Effet en base : ${effects} ligne(s). Doublon(s) ignoré(s) : ${duplicates}.`)
  process.exit(effects === 1 && duplicates === 1 ? 0 : 1)
}

main()
