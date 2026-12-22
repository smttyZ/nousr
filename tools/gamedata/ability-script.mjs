// Prints what the game's own ability scripts say about a character: how each hit is labelled, and which event
// each effect listens for. The second source for a kit, after the in-game text (kit-text.mjs), when the text is ambiguous.
// Usage: node tools/gamedata/ability-script.mjs <characterId> [--version 1] [--json]      e.g. 1218 for Jiaoqiu
//        node tools/gamedata/ability-script.mjs --lc <lightConeId> | --set <setId>          e.g. --lc 23056, --set 315
//        A light cone or set is printed whole, with the noise taken out: its script is short, and the event an effect hangs on
//        (OnBeforeAttack, OnAfterSkillUse ...) is what the text leaves open. OnBefore... already holds for that same action.
//        --version 1 reads the buffed ("Nova Flare") script. --json prints the script file's path instead, to read it whole.
// Needs AvatarConfig in .gamedata/. The script is downloaded from the commit named in .gamedata/SOURCE.txt.
//
// The developers' attack labels: Normal = Basic ATK, BPSkill = Skill, Ultra = Ultimate, Insert = Follow-Up ATK,
// Pursued = Additional DMG, DOT = damage over time, TrueDamage = True DMG, Maze = Technique.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_DIR } from './lib.mjs'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { version: { type: 'string', default: '0' }, json: { type: 'boolean', default: false }, lc: { type: 'string' }, set: { type: 'string' } } })
if (values.lc || values.set) {
  await printEquipment(values.lc ? `Ability${values.lc}` : `Ability5${values.set}`)
  process.exit(0)
}
const id = Number(positionals[0])
if (!id) throw new Error('usage: node tools/gamedata/ability-script.mjs <characterId> [--version 1] [--json]')

const avatar = JSON.parse(readFileSync(`${DEFAULT_DIR}/AvatarConfig.json`, 'utf8')).find((a) => a.AvatarID === id)
if (!avatar) throw new Error(`no character ${id} in AvatarConfig`)
// Config/ConfigCharacter/Avatar/Avatar_Jiaoqiu_00_Config.json -> Avatar_Jiaoqiu_00_Ability.json
const plain = basename(avatar.JsonPath).replace('_Config.json', '_Ability.json')
const path = values.version === '0' ? plain : `Advanced/${plain.replace('Avatar_', 'Avatar_Advanced_')}`

const dir = `${DEFAULT_DIR}/ability`
const file = `${dir}/${basename(path)}`
if (!existsSync(file)) {
  const ref = readFileSync(`${DEFAULT_DIR}/SOURCE.txt`, 'utf8').split(' ')[0]
  const url = `https://raw.githubusercontent.com/DimbreathBot/TurnBasedGameData/${ref}/Config/ConfigAbility/Avatar/${path}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} for ${url}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${file}.part`, await response.text())
  renameSync(`${file}.part`, file)
}
if (values.json) {
  console.log(file)
  process.exit(0)
}

const isObject = (x) => x !== null && typeof x === 'object'
const labels = new Map()
const modifiers = new Map()
/** Walks the script; `where` is the ability or modifier it is inside. */
function walk(node, where) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, where))
  if (!isObject(node)) return
  if (typeof node.AttackType === 'string') {
    const key = `${where}: ${node.AttackType}`
    labels.set(key, (labels.get(key) ?? 0) + 1)
  }
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'Modifiers' || key === 'GlobalModifiers') && isObject(value)) {
      for (const [name, modifier] of Object.entries(value)) {
        modifiers.set(name, modifier)
        walk(modifier, name)
      }
    } else walk(value, where)
  }
}
const script = JSON.parse(readFileSync(file, 'utf8'))
for (const ability of script.AbilityList ?? []) walk(ability, ability.Name)
walk({ GlobalModifiers: script.GlobalModifiers }, '')

const VISUAL = /Effect|WaitSecond|EnergyBar|Perform|Animation|Camera|Sound|UI/
/** The steps of an event in order, visuals left out. */
function steps(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => steps(n, out))
  else if (isObject(node)) {
    const type = typeof node.$type === 'string' ? node.$type.split('.').at(-1) : undefined
    if (type && !VISUAL.test(type) && type !== 'TargetAlias') out.push(typeof node.ModifierName === 'string' ? `${type}(${node.ModifierName})` : type)
    for (const [key, value] of Object.entries(node)) if (key !== '$type') steps(value, out)
  }
  return out
}

console.log(`# ${basename(file)}\n\n## Attack labels`)
for (const [key, count] of labels) console.log(`- ${key}${count > 1 ? ` x${count}` : ''}`)
console.log('\n## Effects (modifiers), the moment their duration counts down, and what they listen for')
for (const [name, modifier] of modifiers) {
  console.log(`\n### ${name}${modifier.LifeStepMoment ? `  [counts down at ${modifier.LifeStepMoment}]` : ''}`)
  const callbacks = modifier._CallbackList
  for (const callback of Array.isArray(callbacks) ? callbacks : []) {
    const list = steps(callback.CallbackConfig)
    if (list.length > 0) console.log(`- ${callback.Event}: ${list.join(' > ')}`)
  }
}

/** Downloads one script file of the pinned commit into .gamedata/ability/, once. Returns its text, or undefined when there is none. */
async function equipmentScript(path) {
  const file = `${DEFAULT_DIR}/ability/${basename(path)}`
  if (!existsSync(file)) {
    const ref = readFileSync(`${DEFAULT_DIR}/SOURCE.txt`, 'utf8').split(' ')[0]
    const response = await fetch(`https://raw.githubusercontent.com/DimbreathBot/TurnBasedGameData/${ref}/Config/ConfigAbility/${path}`)
    if (response.status === 404) return undefined
    if (!response.ok) throw new Error(`${response.status} for ${path}`)
    mkdirSync(`${DEFAULT_DIR}/ability`, { recursive: true })
    writeFileSync(`${file}.part`, await response.text())
    renameSync(`${file}.part`, file)
  }
  return readFileSync(file, 'utf8')
}

/** Prints every ability whose name starts with `name`. Equipment is split over one file per game version (Equip30 is 3.0). */
async function printEquipment(name) {
  const files = ['EquipmemtAbility', 'RelicAbility', ...Array.from({ length: 20 }, (_, i) => `Equip${30 + i}`)]
  let found = false
  for (const file of files) {
    const text = await equipmentScript(`Equip/${file}.json`)
    if (text === undefined || !text.includes(name)) continue
    for (const ability of JSON.parse(text).AbilityList ?? []) {
      if (!ability.Name?.startsWith(name)) continue
      found = true
      console.log(`# ${ability.Name}  (${file}.json)\n${JSON.stringify(plainScript(ability), null, 1).replace(/["{}[\],]/g, '').replace(/\n\s*(?=\n)/g, '')}`)
    }
  }
  if (!found) throw new Error(`no script named ${name}`)
}

/** A script with fixed values, target aliases and type names written short, and formulas as (formula). */
function plainScript(node) {
  if (Array.isArray(node)) return node.map(plainScript)
  if (typeof node === 'string') return node.replace('RPG.GameCore.', '')
  if (node === null || typeof node !== 'object') return node
  if (node.IsDynamic === false && node.FixedValue) return node.FixedValue.Value
  if (node.IsDynamic === true) return '(formula)'
  if (node.$type?.endsWith('TargetAlias')) return `@${node.Alias}`
  const keys = Object.keys(node)
  if (keys.length === 1 && keys[0] === 'Value') return node.Value
  return Object.fromEntries(keys.filter((k) => k !== 'DynamicValues').map((k) => [k === '$type' ? 'do' : k, plainScript(node[k])]))
}
