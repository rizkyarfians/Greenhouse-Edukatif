import { readFile } from 'node:fs/promises'
import { runScreening } from '../server/src/crop-screening.js'
import { demoLand, demoInput } from '../src/screening-demo.js'

const sample = { profile: demoLand, input: demoInput, weather: false }
const print = value => console.log(JSON.stringify(value, null, 2))
const [file, extra] = process.argv.slice(2)

try {
  if (extra) throw new Error('Pakai maksimal satu argumen: path file JSON atau --sample.')
  if (file === '--sample') {
    print(sample)
  } else if (file === '--help') {
    console.log('node scripts/check-screening.js [input.json | --sample]')
  } else {
    const { profile, input, weather } = file ? JSON.parse(await readFile(file, 'utf8')) : sample
    const result = await runScreening({ profile, input, consent: weather === true })
    print(result)
    if (result.error) process.exitCode = 1
  }
} catch (error) {
  console.error('Gagal menjalankan screening: ' + error.message)
  process.exitCode = 1
}
