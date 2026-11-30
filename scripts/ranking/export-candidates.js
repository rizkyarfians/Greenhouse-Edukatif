import { readFile } from 'node:fs/promises'
import { runScreening } from '../../server/src/crop-screening.js'
import { demoLand, demoInput } from '../../src/screening-demo.js'

const crops = ['chili', 'cucumber', 'melon']
const factors = ['temperature', 'ph', 'soil', 'drain', 'water']

function demoCases() {
  return Array.from({ length: 8 }, (_, index) => {
    const preferred = crops[index % crops.length]
    return {
      site: 'demo-' + (index + 1), season: 'contoh',
      profile: demoLand,
      input: { ...demoInput, indoorTemperature: [23, 26, 29][index % 3] },
      labels: Object.fromEntries(crops.map(crop => [crop, crop === preferred ? 3 : 0])),
    }
  })
}

async function exportCase({ site, season, profile, input, labels = {} }) {
  if (typeof site !== 'string' || !site.trim() || typeof season !== 'string' || !season.trim() ||
      profile?.landType !== 'greenhouse') throw new Error('Setiap kasus perlu site, season, dan profil greenhouse.')
  const report = await runScreening({ profile, input, consent: false })
  if (report.error) throw new Error(site + '/' + season + ': ' + report.error)
  const candidates = []
  const excluded = []
  for (const result of report.results.filter(row => crops.includes(row.crop.id))) {
    const crop = result.crop.id
    if (result.verdict !== 'candidate') {
      excluded.push({ crop, status: result.verdict, blocks: result.blocks, missing: result.missing, risks: result.risks })
      continue
    }
    const label = Object.hasOwn(labels, crop) ? labels[crop] : null
    if (label !== null && (!Number.isInteger(label) || label < 0 || label > 3)) {
      throw new Error(site + '/' + season + ': label ' + crop + ' harus 0–3.')
    }
    const scores = new Map(result.checks.map(({key, score}) => [key, score]))
    candidates.push({
      crop, label, baselineScore: result.score,
      features: [report.cropClimate.temperature, report.input.ph, ...factors.map(key => scores.get(key))],
    })
  }
  return { site, season, candidates, excluded }
}

try {
  const [file, ...extra] = process.argv.slice(2)
  if (!file || extra.length) throw new Error('Pemakaian: node scripts/ranking/export-candidates.js --demo, --template, atau input.json')
  if (file === '--template') {
    console.log(JSON.stringify([{
      site: 'greenhouse-01', season: '2026-11', profile: demoLand, input: demoInput,
      labels: Object.fromEntries(crops.map(crop => [crop, null])),
    }], null, 2))
    process.exit(0)
  }
  const demo = file === '--demo'
  const cases = demo ? demoCases() : JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  if (!Array.isArray(cases) || !cases.length) throw new Error('Input harus array kasus JSON yang tidak kosong.')
  const groups = await Promise.all(cases.map(exportCase))
  const ids = groups.map(({site, season}) => JSON.stringify([site, season]))
  if (new Set(ids).size !== ids.length) throw new Error('Kombinasi site dan season harus unik.')
  console.log(JSON.stringify({
    version: 1, source: demo ? 'synthetic' : 'user-supplied',
    features: ['indoorTemperature', 'ph', ...factors.map(key => key + 'Score')],
    crops, groups,
  }, null, 2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
