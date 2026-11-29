import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import Fastify from 'fastify'
import { buildApp } from '../src/app.js'
import { registerAccountStorage } from '../src/account-storage.js'
import { shiftDate } from '../../src/climate-core.js'

const profile = {
  version: 1, name: 'Malang', landType: 'open-field',
  points: [{lat:-8, lon:112.6}, {lat:-8, lon:112.601}, {lat:-8.001, lon:112.601}],
}
const input = {ph: 6.5, water: 'reliable', drain: 'good', soil: 'loam', usable: 80, indoorTemperature: null}
const fingerprint = JSON.stringify(profile.points.map(({lat,lon}) => [lat,lon]))
const path = '/api/screening/guest'

function historicalResponse(url, validDays, unit = '°C') {
  const params = new URL(url).searchParams
  const start = params.get('start_date')
  return Response.json({
    latitude: -8, longitude: 112.5,
    daily_units: {temperature_2m_mean: unit, precipitation_sum: 'mm'},
    daily: {time: Array.from({length:90}, (_,i) => shiftDate(start,i)),
      temperature_2m_mean: Array.from({length:90}, (_,i) => i < validDays ? 25 : null),
      precipitation_sum: Array(90).fill(3)},
  })
}

test('guest screening uses only server weather and distinguishes measured coverage and unknowns', async t => {
  let validDays = 72
  let unit = '°C'
  const fetchWeather = t.mock.fn(async url => historicalResponse(url, validDays, unit))
  const pool = Object.assign(new EventEmitter(), {end: async () => {}})
  const app = buildApp({pool, fetchWeather})
  t.after(() => app.close())
  const screen = payload => app.inject({method:'POST', url:path, payload:{profile, input, ...payload}})
  const withoutConsent = await screen({weather: false, climate: {temperature: 999}})
  assert.equal(withoutConsent.statusCode, 200)
  assert.equal(fetchWeather.mock.callCount(), 0)
  assert.equal(withoutConsent.json().cropClimate.temperature, null)

  const response = await screen({weather: true})
  assert.equal(response.statusCode, 200)
  const report = response.json()
  assert.equal(report.id, null)
  assert.equal(report.climate.temperature, 25)
  assert.equal(report.verification.coverage.temperature.days, 72)
  assert.equal(report.verification.weather.model, 'ERA5')
  assert.equal(report.verification.field, 'not-validated')
  const {score, coverage} = report.results.find(row => row.crop.id === 'rice')
  // Temperature, pH and soil score full points; non-paddy drainage scores 40%, reliable water 85%.
  assert.deepEqual({score,coverage}, {score:84,coverage:100})

  validDays = 71
  const limited = await screen({weather: true})
  assert.equal(limited.json().cropClimate.temperature, null)
  assert.equal(limited.json().results[0].coverage, 75)
  unit = '°F'
  assert.equal((await screen({weather: true})).json().verification.weather.status, 'invalid')
  const indoor = await screen({profile:{...profile,landType:'greenhouse'},input:{...input,indoorTemperature:29},weather:true})
  assert.equal(indoor.json().cropClimate.temperature, 29)
  assert.equal((await screen({input:{...input,ph:15}})).statusCode, 400)
})

test('account screening archives snapshots, replays without cloud, and isolates accounts', async t => {
  const records = new Map()
  const pool = {async query(sql, [owner, id, record]){
    if (sql.startsWith('SELECT profile')) return {rows: [{profile}]}
    const key = owner + ':' + id
    if (sql.startsWith('INSERT')) records.set(key, record)
    return {rows: records.has(key) ? [{record:records.get(key)}] : []}
  }}
  const fetchWeather = t.mock.fn(async url => historicalResponse(url, 90))
  const app = Fastify()
  registerAccountStorage(app, {pool, fetchWeather, readGoogleUser: () => null, verifyFirebase:async token => 'firebase:'+token})
  t.after(() => app.close())
  const headers = {authorization: 'Bearer owner'}
  const create = expectedFingerprint => app.inject({method:'POST',url:'/api/storage/screenings',headers,
    payload:{input,weather:true,expectedFingerprint,expectedLandType:profile.landType}})
  assert.equal((await create('changed')).statusCode, 409)
  assert.equal(fetchWeather.mock.callCount(),0)
  const response = await create(fingerprint)
  assert.equal(response.statusCode,200)
  const {id} = response.json()
  assert.ok(id)
  assert.equal(records.size,1)
  const url = '/api/storage/screenings/'+id
  assert.equal((await app.inject({url,headers})).json().id,id)
  assert.equal((await app.inject({url:url+'/replay',headers})).json().status,'matched')
  const saved = records.get('firebase:owner:'+id)
  saved.output.results[0].score = -1
  assert.equal((await app.inject({url:url+'/replay',headers})).json().status,'mismatch')
  assert.equal(fetchWeather.mock.callCount(),1)
  assert.equal((await app.inject({url,headers:{authorization:'Bearer other'}})).statusCode,404)
  assert.equal((await app.inject({url})).statusCode,401)
})
