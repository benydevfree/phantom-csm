import { Pool, type PoolClient } from 'pg'

// Réserve séparée de celle des traitements : chaque message en cours garde une connexion, et son
// traitement en demande une autre. Avec une seule réserve, le worker se fige. 7 files × 5 = 35.
const claims = new Pool({ connectionString: process.env.DATABASE_URL, max: 35 })

export type RunResult = 'processed' | 'duplicate'

// La marque « déjà traité » et les écritures faites avec `client` sont validées ensemble.
// Un worker tué avant le COMMIT ne laisse rien : le message est relivré et retraité.
// Deux livraisons simultanées : la seconde attend sur la clé primaire, puis voit le conflit.
// Limite : un appel externe (scraping, modèle d'IA) interrompu peut être refait.
export async function runOnce(
  queue: string,
  messageId: string,
  fn: (client: PoolClient) => Promise<void>
): Promise<RunResult> {
  const client = await claims.connect()
  try {
    await client.query('BEGIN')
    const claim = await client.query(
      'INSERT INTO processed_messages (queue, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [queue, messageId]
    )
    if (claim.rowCount === 0) {
      await client.query(
        'UPDATE processed_messages SET duplicates = duplicates + 1 WHERE queue = $1 AND message_id = $2',
        [queue, messageId]
      )
      await client.query('COMMIT')
      return 'duplicate'
    }
    await fn(client)
    await client.query('COMMIT')
    return 'processed'
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}
