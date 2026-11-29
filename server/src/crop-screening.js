import { randomUUID } from 'node:crypto'
import { allCrops, modelVersion } from '../../src/crop-database.js'
import { summarizeDaily, shiftDate } from '../../src/climate-core.js'
import { landProfile } from '../../src/land-profile.js'
import { cropChoices, climateForType } from '../../src/land-type.js'
import { extractClimate, rank } from '../../src/recommendation-core.js'

const historyEndpoint = 'https://archive-api.open-meteo.com/v1/archive'
const methodology = 'https://www.fao.org/geospatial/data-and-tools/data-portals/ecocrop/en'
const options = {
  water: ['unknown', 'reliable', 'limited', 'rain'],
  soil: ['unknown', 'loam', 'clay', 'sandy'],
  drain: ['unknown', 'good', 'poor', 'paddy'],
}
const runVersion = 'crop-screening-v1'
const dateAtSite = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' })
const uuidPattern = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const validNumber = (value, min, max) => Number.isFinite(value) && value >= min && value <= max

function normalizeInput(input, landType) {
  if (!input || !Object.entries(options).every(([key, choices]) => choices.includes(input[key])) ||
      !validNumber(input.usable, 1, 100) || (input.ph !== null && !validNumber(input.ph, 0, 14)) ||
      (input.indoorTemperature !== null && !validNumber(input.indoorTemperature, 0, 60)) ||
      (landType === 'greenhouse' && input.drain === 'paddy')) return null
  const { water, soil, drain, usable, ph } = input
  return { water, soil, drain, usable, ph, indoorTemperature: landType === 'greenhouse' ? input.indoorTemperature : null }
}

async function archive(center, now, consent, fetchWeather) {
  if (!consent) return { status: 'not-requested' }
  const parts = Object.fromEntries(dateAtSite.formatToParts(new Date(now)).map(({type, value}) => [type, value]))
  const end = shiftDate(parts.year + '-' + parts.month + '-' + parts.day, -6)
  const start = shiftDate(end, -89)
  const params = new URLSearchParams({
    latitude: center.lat.toFixed(4), longitude: center.lon.toFixed(4),
    models: 'era5', daily: 'temperature_2m_mean,precipitation_sum',
    timezone: 'Asia/Jakarta', start_date: start, end_date: end,
  })
  const source = { status: 'unavailable', provider: 'Open-Meteo', model: 'ERA5', resolution: '0,25°',
    endpoint: historyEndpoint, docs: 'https://open-meteo.com/en/docs/historical-weather-api',
    query: Object.fromEntries(params), start, end, fetchedAt: null }
  try {
    const response = await fetchWeather(historyEndpoint + '?' + params, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) return source
    const data = await response.json()
    const daily = data?.daily
    const dates = daily?.time
    const temperature = daily?.temperature_2m_mean
    const rain = daily?.precipitation_sum
    if (data?.daily_units?.temperature_2m_mean !== '°C' || data?.daily_units?.precipitation_sum !== 'mm' ||
        !Array.isArray(dates) || !dates.length || dates.length > 90 || new Set(dates).size !== dates.length ||
        !dates.every(date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= start && date <= end) ||
        !Array.isArray(temperature) || !Array.isArray(rain) ||
        temperature.length !== dates.length || rain.length !== dates.length) return {...source, status: 'invalid'}
    return {...source, status: 'available', fetchedAt: new Date().toISOString(), grid: {
      lat: validNumber(data.latitude, -90, 90) ? data.latitude : null,
      lon: validNumber(data.longitude, -180, 180) ? data.longitude : null,
    }, daily: {
      time: dates,
      temperature_2m_mean: temperature.map(value => validNumber(value, -100, 70) ? value : null),
      precipitation_sum: rain.map(value => validNumber(value, 0, 5000) ? value : null),
    }}
  } catch {
    return source
  }
}

const history = weather => weather.daily ? summarizeDaily(weather.daily, weather.start, weather.end) : null

function calculate(snapshot) {
  const { land, weather, input, createdAt, crops } = snapshot
  const climate = extractClimate({ fetchedAt: weather.fetchedAt, history: history(weather) }, createdAt)
  const cropClimate = climateForType(climate, land.type, input.indoorTemperature)
  return { climate, cropClimate, results: rank(crops, {...input, areaM2: land.areaM2}, cropClimate) }
}

function verifyCalculation(results) {
  return results.length > 0 && results.every(({ checks, score, coverage, population, effectiveArea, crop }) => {
    if (checks.some(({score}) => score !== null && !validNumber(score, 0, 1))) return false
    const accepted = checks.filter(check => check.score !== null)
    const weight = accepted.reduce((sum, check) => sum + check.weight, 0)
    const points = accepted.reduce((sum, check) => sum + check.weight * check.score, 0)
    return weight === coverage && (weight ? Math.round(points / weight * 100) : null) === score &&
      validNumber(effectiveArea, 0, Number.MAX_SAFE_INTEGER) &&
      population === Math.floor(effectiveArea / (crop.spacing[0] * crop.spacing[1]))
  })
}

// Canonicalize JSON objects because PostgreSQL JSONB can reorder object keys.
const canonical = value => JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
  ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
  : entry)

function present(snapshot, output, id = null) {
  const { daily, ...weather } = snapshot.weather
  const summary = history(snapshot.weather)?.summary
  return {
    ...output, id, createdAt: snapshot.createdAt, modelVersion: snapshot.modelVersion, input: snapshot.input,
    verification: { calculation: 'passed', field: 'not-validated', version: snapshot.version,
      weather, coverage: summary ? { temperature: summary.temperature, rain: summary.rain } : null,
      areaM2: snapshot.land.areaM2, landType: snapshot.land.type, fingerprint: snapshot.land.fingerprint, methodology },
  }
}

export async function runScreening({ profile, input, consent, fetchWeather = fetch, pool, owner, expectedFingerprint, expectedLandType }) {
  const land = landProfile(profile)
  input = land && normalizeInput(input, land.landType)
  if (!land?.center || !validNumber(land.areaM2, 0.001, Number.MAX_SAFE_INTEGER) || !input) return { error: 'invalid-screening-input' }
  const fingerprint = JSON.stringify(land.points.map(p => [p.lat, p.lon]))
  if (owner && (fingerprint !== expectedFingerprint || land.landType !== expectedLandType)) return { error: 'land-changed' }
  const createdAt = new Date().toISOString()
  const snapshot = {
    version: runVersion, modelVersion, createdAt, input,
    land: { type: land.landType, areaM2: land.areaM2, fingerprint },
    weather: await archive(land.center, createdAt, consent, fetchWeather),
    crops: cropChoices(allCrops, land.landType),
  }
  const output = calculate(snapshot)
  if (!verifyCalculation(output.results)) return { error: 'screening-check-failed' }
  const id = owner ? randomUUID() : null
  if (id) await pool.query('INSERT INTO account_crop_assessments (owner_key, assessment_id, record) VALUES ($1, $2, $3)',
    [owner, id, { snapshot, output }])
  return present(snapshot, output, id)
}

export async function readScreening(pool, owner, id, replay = false) {
  if (!uuidPattern.test(id)) return null
  const { rows } = await pool.query('SELECT record FROM account_crop_assessments WHERE owner_key = $1 AND assessment_id = $2', [owner, id])
  if (!rows.length) return null
  const { snapshot, output } = rows[0].record
  if (!replay) return present(snapshot, output, id)
  if (snapshot.version !== runVersion) return { status: 'version-unavailable' }
  const replayed = calculate(snapshot)
  return { status: verifyCalculation(replayed.results) && canonical(output) === canonical(replayed) ? 'matched' : 'mismatch' }
}

export function sendScreening(result, reply) {
  if (result.error) return reply.code({ 'invalid-screening-input': 400, 'land-changed': 409 }[result.error] ?? 422).send(result)
  return result
}

export function screeningLimit() {
  const minute = 60_000
  let window = 0
  const counts = new Map()
  return async (request, reply) => {
    const current = Math.floor(Date.now() / minute)
    if (window !== current) {
      counts.clear()
      window = current
    }
    const count = counts.get(request.ip) ?? 0
    if (count >= 12 || (!count && counts.size >= 1024)) {
      return reply.header('Retry-After', '60').code(429).send({ error: 'screening-rate-limit' })
    }
    counts.set(request.ip, count + 1)
  }
}

export function registerGuestScreening(app, fetchWeather) {
  app.post('/api/screening/guest', { bodyLimit: 32_768, preHandler: screeningLimit() }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') return reply.code(415).send({ error: 'invalid-content-type' })
    const { profile, input, weather } = request.body ?? {}
    return sendScreening(await runScreening({ profile, input, consent: weather === true, fetchWeather }), reply)
  })
}
