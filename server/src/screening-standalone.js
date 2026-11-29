import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import { registerGuestScreening } from './crop-screening.js'

const port = Number(process.env.AI_STANDALONE_PORT ?? 3010)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('AI_STANDALONE_PORT harus berupa bilangan bulat antara 1 dan 65535')
}

const dist = new URL('../../dist-standalone/', import.meta.url)
const builtPage = await readFile(new URL('recommendation.html', dist), 'utf8')
const page = builtPage.replace('<html ', '<html data-standalone ')
const app = Fastify()
app.register(fastifyStatic, { root: fileURLToPath(new URL('assets/', dist)), prefix: '/assets/' })
app.get('/', async (_, reply) => reply.header('Cache-Control', 'no-store').type('text/html').send(page))
registerGuestScreening(app)

const address = await app.listen({ host: '127.0.0.1', port })
console.log('Uji AI standalone: ' + address)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
