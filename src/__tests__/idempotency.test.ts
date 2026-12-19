import { vi, describe, it, expect, beforeEach } from 'vitest'

const client = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn() }))

vi.mock('pg', () => ({ Pool: vi.fn(function () { return { connect: async () => client, query: vi.fn() } }) }))

import { runOnce } from '../idempotency'

const statements = () => client.query.mock.calls.map(([sql]) => String(sql).split(' ')[0])

describe('runOnce', () => {
  beforeEach(() => {
    client.query.mockReset().mockResolvedValue({ rowCount: 1 })
    client.release.mockReset()
  })

  it('valide la marque et les écritures dans la même transaction', async () => {
    await expect(runOnce('q', 'm', async (c) => { await c.query('WORK') })).resolves.toBe('processed')

    expect(statements()).toEqual(['BEGIN', 'INSERT', 'WORK', 'COMMIT'])
    expect(client.release).toHaveBeenCalled()
  })

  it('compte le doublon sans lancer le traitement', async () => {
    client.query.mockResolvedValue({ rowCount: 0 })
    const fn = vi.fn()

    await expect(runOnce('q', 'm', fn)).resolves.toBe('duplicate')

    expect(fn).not.toHaveBeenCalled()
    expect(statements()).toEqual(['BEGIN', 'INSERT', 'UPDATE', 'COMMIT'])
  })

  it('annule la marque quand le traitement échoue', async () => {
    await expect(runOnce('q', 'm', async () => { throw new Error('boom') })).rejects.toThrow('boom')

    expect(statements()).toEqual(['BEGIN', 'INSERT', 'ROLLBACK'])
    expect(client.release).toHaveBeenCalled()
  })
})
