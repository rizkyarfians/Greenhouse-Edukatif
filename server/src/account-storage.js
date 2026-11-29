import { randomUUID } from 'node:crypto'
import { readProject } from '../../src/simulation-storage.js'
import { landProfile } from '../../src/land-profile.js'
import { readScreening, runScreening, screeningLimit, sendScreening } from './crop-screening.js'

const revisionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const simulation = row => ({ ...row.project, id: row.simulation_id, updatedAt: row.updated_at.getTime() })
const land = row => row ? { profile: { ...row.profile, updatedAt: row.updated_at.toISOString() }, revision: row.revision } : { profile: null, revision: null }

export function registerAccountStorage(app, { pool, verifyFirebase, readGoogleUser, googleOrigin, fetchWeather }) {
  app.register(async routes => {
    routes.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store')
      const auth = request.headers.authorization
      if (auth) {
        if (!verifyFirebase) return reply.code(503).send({ error: 'firebase-auth-unconfigured' })
        if (!auth.startsWith('Bearer ')) return reply.code(401).send({ error: 'unauthenticated' })
        try {
          request.ownerKey = await verifyFirebase(auth.slice(7))
        } catch {
          return reply.code(503).send({ error: 'firebase-verification-unavailable' })
        }
      } else {
        const user = readGoogleUser(request)
        if (user) {
          if (request.method !== 'GET' && request.headers.origin !== googleOrigin) {
            return reply.code(403).send({ error: 'invalid-origin' })
          }
          request.ownerKey = 'google:' + user.sub
        }
      }
      if (!request.ownerKey) return reply.code(401).send({ error: 'unauthenticated' })
    })
    routes.decorateRequest('ownerKey', null)

    routes.get('/simulations', async request => {
      const { rows } = await pool.query(`
        SELECT simulation_id, project, updated_at FROM account_simulations
        WHERE owner_key = $1 ORDER BY updated_at DESC
      `, [request.ownerKey])
      return rows.map(simulation)
    })

    routes.put('/simulations/:id', async (request, reply) => {
      const id = request.params.id
      const project = readProject(id, { ...request.body, updatedAt: Date.now() })
      if (!project || project.name.length > 60) return reply.code(400).send({ error: 'invalid-simulation' })
      const { id: _, updatedAt, ...fields } = project
      const onConflict = request.query.copy === '1' ? 'DO NOTHING' :
        'DO UPDATE SET project = EXCLUDED.project, updated_at = clock_timestamp()'
      const { rowCount } = await pool.query(`
        INSERT INTO account_simulations(owner_key, simulation_id, project) VALUES ($1, $2, $3)
        ON CONFLICT (owner_key, simulation_id) ${onConflict}
      `, [request.ownerKey, id, fields])
      return { saved: rowCount === 1 }
    })

    routes.post('/screenings', { bodyLimit: 32_768, preHandler: screeningLimit() }, async (request, reply) => {
      if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return reply.code(415).send({ error: 'invalid-content-type' })
      }
      const { rows } = await pool.query('SELECT profile FROM account_land_profiles WHERE owner_key = $1', [request.ownerKey])
      if (!rows.length) return reply.code(409).send({ error: 'missing-land-profile' })
      const { input, weather, expectedFingerprint, expectedLandType } = request.body ?? {}
      const assessment = await runScreening({ profile: rows[0].profile, input, consent: weather === true,
        fetchWeather, pool, owner: request.ownerKey, expectedFingerprint, expectedLandType })
      return sendScreening(assessment, reply)
    })

    for (const [path, replay] of [['/screenings/:id', false], ['/screenings/:id/replay', true]]) {
      routes.get(path, async (request, reply) => {
        const assessment = await readScreening(pool, request.ownerKey, request.params.id, replay)
        return assessment ?? reply.code(404).send({ error: 'screening-not-found' })
      })
    }

    routes.get('/land', async request => {
      const { rows } = await pool.query('SELECT profile, revision, updated_at FROM account_land_profiles WHERE owner_key = $1', [request.ownerKey])
      return land(rows[0])
    })

    routes.put('/land', async (request, reply) => {
      const previous = request.body?.revision
      const profile = landProfile(request.body?.profile)
      if (!profile || (previous !== null && (typeof previous !== 'string' || !revisionPattern.test(previous)))) {
        return reply.code(400).send({ error: 'invalid-land-profile' })
      }

      const args = [request.ownerKey, randomUUID(), profile]
      const { rows } = previous === null
        ? await pool.query(`
          INSERT INTO account_land_profiles(owner_key, revision, profile) VALUES ($1, $2, $3)
          ON CONFLICT (owner_key) DO NOTHING RETURNING profile, revision, updated_at
        `, args)
        : await pool.query(`
          UPDATE account_land_profiles SET revision = $2, profile = $3, updated_at = clock_timestamp()
          WHERE owner_key = $1 AND revision = $4 RETURNING profile, revision, updated_at
        `, [...args, previous])
      if (!rows.length) return reply.code(409).send({ error: 'land-conflict' })
      return land(rows[0])
    })

    routes.delete('/land', async (request, reply) => {
      const revision = request.body?.revision
      if (typeof revision !== 'string' || !revisionPattern.test(revision)) return reply.code(400).send({ error: 'invalid-revision' })
      const { rowCount } = await pool.query('DELETE FROM account_land_profiles WHERE owner_key = $1 AND revision = $2',
        [request.ownerKey, revision])
      if (!rowCount) return reply.code(409).send({ error: 'land-conflict' })
      return reply.code(204).send()
    })
  }, { prefix: '/api/storage' })
}
