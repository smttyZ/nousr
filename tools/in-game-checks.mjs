// Lists what the code still wants somebody to look at in the game: every `IN-GAME CHECK` note, by the file it is in.
//
// Usage: node tools/in-game-checks.mjs            how many per file
//        node tools/in-game-checks.mjs kafka      the notes of the files whose name contains "kafka"
//        node tools/in-game-checks.mjs --all      all of them
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const root = join(import.meta.dirname, '..', 'src')
const [asked] = process.argv.slice(2)

const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.ts') && !f.name.endsWith('.test.ts'))
  .map((f) => join(f.parentPath, f.name))
  .sort((a, b) => basename(a).localeCompare(basename(b)))

/** The note, and the comment lines that continue it: up to an empty line, the next bullet or note, or the comment's end. */
function notes(text) {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/^\s*(\/\*\*?|\*\/|\*|\/\/)?\s?/, '').replace(/\*\/\s*$/, '').trimEnd())
  const out = []
  lines.forEach((line, i) => {
    const at = line.indexOf('IN-GAME CHECK')
    if (at < 0) return
    let note = line.slice(at + 'IN-GAME CHECK'.length).replace(/^S?:?\s*/, '')
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim()
      if (next === '' || /^(- |IN-GAME CHECK|NOT MODELLED|export |const |@)/.test(next)) break
      note += ` ${next}`
    }
    out.push(note.trim())
  })
  return out
}

let total = 0
for (const file of files) {
  const found = notes(readFileSync(file, 'utf8'))
  if (found.length === 0) continue
  const name = basename(file, '.ts')
  total += found.length
  if (asked === undefined) console.log(`${String(found.length).padStart(3)}  ${name}`)
  else if (asked === '--all' || name.toLowerCase().includes(asked.toLowerCase())) {
    console.log(`\n${name}`)
    for (const note of found) console.log(`  - ${note}`)
  }
}
if (asked === undefined) console.log(`${String(total).padStart(3)}  in all. Name one to read its notes: node tools/in-game-checks.mjs kafka`)
