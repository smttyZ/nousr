/**
 * Damage kernel backed by Fribbels' hsr-optimizer (MIT, https://github.com/fribbels/hsr-optimizer),
 * read from the pinned submodule at vendor/hsr-optimizer. No Fribbels logic is copied here: this
 * file builds the same request Fribbels' own stat simulation takes and reads its result.
 *
 * This is the only directory that imports Fribbels. It is type-checked with tsconfig.fribbels.json,
 * which uses Fribbels' compiler options.
 */
import { BasicKey } from '../../../vendor/hsr-optimizer/src/lib/optimization/basicStatsArray'
import { DamageFunctionType } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/damage/damageCalculator'
import { OutputTag } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/tag'
import { generateContext } from '../../../vendor/hsr-optimizer/src/lib/optimization/context/calculateContext'
import type { ActionModifier } from '../../../vendor/hsr-optimizer/src/lib/optimization/context/calculateActions'
import { HitDefinitionBuilder } from '../../../vendor/hsr-optimizer/src/lib/conditionals/hitDefinitionBuilder'
import { characterOptionMapping } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/characterConditionalsResolver'
import { LightConeConditionalsResolver } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/lightConeConditionalsResolver'
import { AToHKey, StatKey } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/keys'
import { Source } from '../../../vendor/hsr-optimizer/src/lib/optimization/buffSource'
import { DamageTag, ElementTag, TargetTag } from '../../../vendor/hsr-optimizer/src/lib/optimization/engine/config/tag'
import { AbilityKind } from '../../../vendor/hsr-optimizer/src/lib/optimization/rotation/turnAbilityConfig'
import { resetConditionalState } from '../../../vendor/hsr-optimizer/src/lib/optimization/conditionalStateUtils'
import { simulateBuild } from '../../../vendor/hsr-optimizer/src/lib/simulations/simulateBuild'
import { runStatSimulations } from '../../../vendor/hsr-optimizer/src/lib/simulations/statSimulation'
import { type Simulation, StatSimTypes } from '../../../vendor/hsr-optimizer/src/lib/simulations/statSimulationTypes'
import { generateFullDefaultForm } from '../../../vendor/hsr-optimizer/src/lib/simulations/utils/benchmarkForm'
import { useScoringStore } from '../../../vendor/hsr-optimizer/src/lib/stores/scoring/scoringStore'
import { getGameMetadata } from '../../../vendor/hsr-optimizer/src/lib/state/gameMetadata'
import { Metadata } from '../../../vendor/hsr-optimizer/src/lib/state/metadataInitializer'
import type { CharacterId } from '../../../vendor/hsr-optimizer/src/types/character'
import type { CharacterConditionalsController, ContentItem } from '../../../vendor/hsr-optimizer/src/types/conditionals'
import type { ElationHit, HealTallyHit, Hit } from '../../../vendor/hsr-optimizer/src/types/hitConditionalTypes'
import type { Form, Teammate } from '../../../vendor/hsr-optimizer/src/types/form'
import type { LightConeId } from '../../../vendor/hsr-optimizer/src/types/lightCone'
import type {
  BasicStats,
  CombatStats,
  ConditionalValues,
  DamageRequest,
  DamageResult,
  CopiedExtraHit,
  ExtraHit,
  HitResult,
  InjectedBuff,
  InjectedDamageType,
  InjectedStat,
  KernelBuild,
  BenchmarkBuild,
  KernelTeammate,
  KernelUnit,
  ScenarioKernel,
} from '../types'
import { EXTRA_ABILITY, SUPER_BREAK_ABILITY, isScannedBuild } from '../types'
import { scannedRelicsByPart, scanSourceInfo } from './scannedRelics'

let metadataReady = false

const TEAMMATE_SLOTS = ['teammate0', 'teammate1', 'teammate2'] as const

export class FribbelsKernel implements ScenarioKernel {
  constructor() {
    // Loads Fribbels' game data and character/light cone registries. Process-wide, so do it once.
    if (!metadataReady) {
      Metadata.initialize()
      liftUncappedSliders()
    correctElements()
      metadataReady = true
    }
  }

  /**
   * Fribbels keeps a buffed (Nova Flare) character as a separate id, `${gameId}b${version}`, beside
   * the original (its HSR-Scanner importer reads ids the same way:
   * vendor/hsr-optimizer/src/lib/importer/kelzFormatParser.tsx).
   */
  characterId(gameId: string, abilityVersion: number | undefined): string {
    if (!/^[0-9]{4}$/.test(gameId)) throw new Error(`"${gameId}" is not a game character id (4 digits)`)
    const known = getGameMetadata().characters as Record<string, unknown>
    const buffed = Object.keys(known)
      .map((id) => new RegExp(`^${gameId}b([0-9]+)$`).exec(id))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b)
    const versions = [...(gameId in known ? [0] : []), ...buffed]
    if (versions.length === 0) throw new Error(`Fribbels has no character with game id ${gameId}`)

    const version = abilityVersion ?? versions[versions.length - 1]!
    if (!versions.includes(version)) {
      throw new Error(
        `Fribbels has no ability_version ${version} of character ${gameId}` +
          `${version > 0 ? ` (no id "${gameId}b${version}")` : ''}. Versions it has: ${versions.join(', ')}`,
      )
    }
    return version === 0 ? gameId : `${gameId}b${version}`
  }

  /**
   * Fribbels' basic stats: the array its simulation fills before any action is evaluated
   * (vendor/hsr-optimizer/src/lib/simulations/simulateBuild.ts, calculateBasicSetEffects,
   * calculateRelicStats, calculateBaseStats). Teammates and conditionals do not reach it.
   */
  basicStats(unit: KernelUnit, build: KernelBuild): BasicStats {
    const form = unitForm(unit, false)
    const { x, context } = simulate(form, build, undefined, undefined, undefined, [unit])
    // x.c is a buffer Fribbels reuses on the next run, so copy the numbers out now.
    const c = x.c.a
    return {
      ATK: c[BasicKey.ATK]!,
      DEF: c[BasicKey.DEF]!,
      HP: c[BasicKey.HP]!,
      SPD: c[BasicKey.SPD]!,
      CR: c[BasicKey.CR]!,
      CD: c[BasicKey.CD]!,
      EHR: c[BasicKey.EHR]!,
      RES: c[BasicKey.RES]!,
      BE: c[BasicKey.BE]!,
      ERR: c[BasicKey.ERR]!,
      OHB: c[BasicKey.OHB]!,
      baseSPD: context.baseSPD,
    }
  }

  scanSource(source: string): { speedVerified: boolean } {
    return scanSourceInfo(source)
  }

  actionDamage(request: DamageRequest): DamageResult {
    if (request.teammates.length > TEAMMATE_SLOTS.length) {
      throw new Error(`A team has at most 3 teammates, got ${request.teammates.length}`)
    }

    const form = unitForm(request.attacker, false)
    request.teammates.forEach((teammate, i) => {
      form[TEAMMATE_SLOTS[i]!] = teammateForm(teammate)
    })

    for (const [set, value] of Object.entries(request.setConditionals ?? {})) {
      const sets = form.setConditionals as Record<string, [undefined, number | boolean]>
      if (!(set in sets)) throw new Error(`Unknown set "${set}" in setConditionals`)
      sets[set] = [undefined, value]
    }

    const enemy = request.enemy ?? {}
    if (enemy.level !== undefined) form.enemyLevel = enemy.level
    if (enemy.count !== undefined) form.enemyCount = enemy.count
    if (enemy.resistance !== undefined) form.enemyResistance = enemy.resistance
    if (enemy.effectResistance !== undefined) form.enemyEffectResistance = enemy.effectResistance
    if (enemy.maxToughness !== undefined) form.enemyMaxToughness = enemy.maxToughness
    if (enemy.elementalWeak !== undefined) form.enemyElementalWeak = enemy.elementalWeak
    if (enemy.weaknessBroken !== undefined) form.enemyWeaknessBroken = enemy.weaknessBroken

    const { x, actionDamage, context, extra } = simulate(
      form, request.build, request.injectedBuffs, request.extraHits, request.attacker.characterId, [request.attacker, ...request.teammates], request.superBreak,
    )

    // x is a buffer Fribbels reuses on the next run, so copy the numbers out now.
    const stats: CombatStats = {
      ATK: x.a[StatKey.ATK]!,
      DEF: x.a[StatKey.DEF]!,
      HP: x.a[StatKey.HP]!,
      SPD: x.a[StatKey.SPD]!,
      CR: x.a[StatKey.CR]!,
      CD: x.a[StatKey.CD]!,
      EHR: x.a[StatKey.EHR]!,
      RES: x.a[StatKey.RES]!,
      BE: x.a[StatKey.BE]!,
      ERR: x.a[StatKey.ERR]!,
      OHB: x.a[StatKey.OHB]!,
      // Weakness Break Efficiency as a fraction, which the runner multiplies an attack's toughness damage by (K7).
      breakEfficiency: x.a[StatKey.BREAK_EFFICIENCY_BOOST]!,
      ELATION: x.a[StatKey.ELATION]!,
      SHARED_ELATION: x.a[StatKey.UNCONVERTIBLE_ELATION_BUFF]!,
    }
    const damage: Record<string, number> = {}
    for (const [ability, value] of Object.entries(actionDamage ?? {})) {
      damage[ability] = value ?? 0
    }
    const extraHitObjects = new Set<Hit>(extra.superBreak ? [...extra.hits, extra.superBreak] : extra.hits)

    // Every hit of every default action. Fribbels evaluates each hit on its own and stores the number
    // in a register (simulateBuild.ts: x.setHitRegisterValue); read them here. Two default actions of
    // one kind (none today) would be joined in declaration order, as Fribbels sums their damage.
    const hits: Record<string, HitResult[]> = {}
    for (const action of context.defaultActions) {
      const list = (hits[action.actionType] ??= [])
      for (const hit of action.hits ?? []) {
        // An extra hit rides on a host action of Fribbels' (see `extraHitModifier`) and is reported as ability EXTRA below.
        if (extraHitObjects.has(hit)) continue
        const scaling = hitScaling(hit, stats)
        const output = hitOutput(hit)
        list.push({ damage: x.getHitRegisterValue(hit.registerIndex), ...(output !== undefined && { output }), ...(scaling !== undefined && { scaling }) })
      }
    }
    if (extra.hits.length > 0) {
      hits[EXTRA_ABILITY] = extra.hits.map((hit, i) => {
        const scaling = hitScaling(hit, stats)
        // A flat hit is priced as a multiple of its owner's Max HP (Fribbels has no flat damage), and that HP divided out again.
        const wanted = request.extraHits![i]!
        const owner = hit.scalingEntity ?? hit.sourceEntity
        const base = 'scalingStat' in wanted && wanted.scalingStat === 'FLAT' ? (owner ? x.getActionValue(StatKey.HP, owner) : stats.HP) : 1
        return { damage: x.getHitRegisterValue(hit.registerIndex) / base, ...(scaling !== undefined && { scaling }) }
      })
      damage[EXTRA_ABILITY] = hits[EXTRA_ABILITY].reduce((sum, hit) => sum + hit.damage, 0)
    }
    if (extra.superBreak) {
      if (x.a[StatKey.SUPER_BREAK_MODIFIER] !== 0) {
        throw new Error("Fribbels' own Super Break switch is on for this request: a kit must keep it off and use `battle.superBreak`, or the damage counts twice")
      }
      damage[SUPER_BREAK_ABILITY] = x.getHitRegisterValue(extra.superBreak.registerIndex)
      hits[SUPER_BREAK_ABILITY] = [{ damage: damage[SUPER_BREAK_ABILITY] }]
    }
    return { damage, hits, stats }
  }
}

/**
 * What a hit produces when it is not damage: Fribbels' `OutputTag` of the hit, as `HitResult.output`. A heal hit's register
 * holds the healed amount (`HealDamageFunction`, damageCalculator.ts:597-620: base heal x (1 + Outgoing Healing Boost) x
 * (1 + heal boost)), which is what `Battle.healAmount` reads.
 */
function hitOutput(hit: Hit): HitResult['output'] {
  switch (hit.outputTag) {
    case OutputTag.HEAL:
      return 'HEAL'
    case OutputTag.SHIELD:
      return 'SHIELD'
    case OutputTag.BUFF:
      return 'BUFF'
    default:
      return undefined
  }
}

/**
 * The multiple of ATK, HP and DEF Fribbels multiplies this hit by (damageCalculator.ts,
 * calculateInitialDamage), with the tick coefficient Additional DMG and DoT hits carry. Only the Crit,
 * Additional and DoT damage functions are priced this way. A hit that adds a share of Break Effect or Elation to its ATK
 * multiple (Sparxie's Ultimate: 60% of her Elation + 50%) has the multiple it comes to now; a kit works out the same one from
 * `Battle.combatStats`. A hit that is not damage has none: undefined.
 */
function hitScaling(hit: Hit, stats: CombatStats): number | undefined {
  if (hit.outputTag !== OutputTag.DAMAGE) return undefined
  let tick = 1
  let fromStats = 0
  if (hit.damageFunctionType === DamageFunctionType.Crit) {
    if (hit.beScaling != null) fromStats += hit.beScaling * Math.min(hit.beCap ?? Infinity, stats.BE)
    if (hit.elationAtkScaling != null) fromStats += hit.elationAtkScaling * stats.ELATION!
  } else if (hit.damageFunctionType === DamageFunctionType.Additional || hit.damageFunctionType === DamageFunctionType.Dot) {
    // A DoT hit (Jiaoqiu's Ashen Roast) is a plain multiple too (DotDamageFunction); its effect chance factor stays in `damage`.
    tick = hit.tickCoefficient ?? 1
  } else if (hit.damageFunctionType === DamageFunctionType.HealTally) {
    // Damage = a referenced heal hit's value x healTallyScaling x the damage multipliers (Fribbels'
    // HealTallyDamageFunction, damageCalculator.ts ~725-745). Its multiple is healTallyScaling, so damage per
    // unit is the referenced heal value with this hit's multipliers (Hyacine's Little Ica, Rainclouds).
    return (hit as HealTallyHit).healTallyScaling
  } else if (hit.damageFunctionType === DamageFunctionType.Elation) {
    // Elation DMG scales with no stat: its multiple is of a constant of the character's level (ElationDamageFunction).
    return (hit as ElationHit).elationScaling
  } else {
    return undefined
  }
  return ((hit.atkScaling ?? 0) + fromStats + (hit.hpScaling ?? 0) + (hit.defScaling ?? 0)) * tick
}

/**
 * One run of Fribbels' simulation. A benchmark build goes through its stat simulation, the same call
 * its own tests make. Scanned relics go through `simulateBuild` directly with the relics the importer
 * read, the call its character preview and optimizer make for a character's real relics. Both end in
 * the same function, so the two paths differ only in where the relic stats come from.
 */
function simulate(
  form: Form,
  build: KernelBuild,
  injectedBuffs?: readonly InjectedBuff[],
  extraHits?: readonly ExtraHit[],
  characterId?: string,
  units: readonly KernelUnit[] = [],
  superBreak = false,
) {
  const extra: ExtraHitSlot = { hits: [] }
  const context = withTraceOverrides(units, () => superBreak || (extraHits !== undefined && extraHits.length > 0)
    ? withExtraHits(characterId!, extraHits ?? [], extra, () => generateContext(form), superBreak)
    : generateContext(form))
  injectBuffs(context, injectedBuffs ?? [])
  if (isScannedBuild(build)) {
    for (const action of context.allActions) resetConditionalState(action)
    const { x, actionDamage } = simulateBuild(scannedRelicsByPart(build), context, null)
    return { x, actionDamage, context, extra }
  }
  return { ...simulateBenchmark(form, build, context), context, extra }
}

/**
 * Switches the units' locked minor traces off for the duration of `run` (K15). Fribbels reads them in `generateContext`
 * (`calculateCustomTraces`, calculateContext.ts:127) from the scoring store's per-character override
 * `traces.deactivated`, which is process-global rather than part of the form, so the previous overrides are put back in `finally`
 * (NouSR is single-threaded and `generateContext` is synchronous). Units with no locked trace leave the store alone.
 */
function withTraceOverrides<T>(units: readonly KernelUnit[], run: () => T): T {
  const wanted = units.filter((u) => u.deactivatedTraces !== undefined && u.deactivatedTraces.length > 0)
  if (wanted.length === 0) return run()
  const store = useScoringStore.getState()
  const previous = store.scoringMetadataOverrides
  const next = { ...previous } as Record<string, (typeof previous)[keyof typeof previous]>
  for (const unit of wanted) {
    next[unit.characterId] = { ...next[unit.characterId], traces: { deactivated: [...unit.deactivatedTraces!] } }
  }
  store.setScoringMetadataOverrides(next as typeof previous)
  try {
    return run()
  } finally {
    useScoringStore.getState().setScoringMetadataOverrides(previous)
  }
}

/** The extra hits as Fribbels hit objects, in the request's order, once `generateContext` has built them. */
interface ExtraHitSlot {
  hits: Hit[]
  /** The Super Break hit, when the request asks for it. */
  superBreak?: Hit
}

/** A Super Break hit of 10 toughness (Fribbels' unit) at 100%. The toughness is `fixed`: the battle's has Break Efficiency in it already. */
function superBreakHit(element: ElementTag): Hit {
  const hit = HitDefinitionBuilder.standardSuperBreak(element).recorded(false).build() as Hit
  return Object.assign(hit, { extraSuperBreakModifier: 1, referenceHit: { toughnessDmg: 0, fixedToughnessDmg: 10 } })
}

/** The hit a `CopiedExtraHit` asks for, from the hit it copies (`template`), before Fribbels numbers the hits. */
function copiedHit(wanted: CopiedExtraHit, template: Hit | undefined): Hit {
  const name = `Extra hit "${wanted.id}"`
  const from = `${wanted.copyOf.ability} hit ${wanted.copyOf.hit}`
  if (template === undefined) throw new Error(`${name}: ${from} does not exist`)
  if (template.outputTag !== OutputTag.DAMAGE) throw new Error(`${name}: ${from} is not a damage hit`)
  const scaling = {
    atkScaling: wanted.scalingStat === 'ATK' ? wanted.multiple : 0,
    hpScaling: wanted.scalingStat === 'HP' || wanted.scalingStat === 'FLAT' ? wanted.multiple : 0,
    defScaling: wanted.scalingStat === 'DEF' ? wanted.multiple : 0,
  }
  if (wanted.damageType === 'SAME') {
    if (template.damageFunctionType !== DamageFunctionType.Crit) throw new Error(`${name}: ${from} is not a direct damage hit, so its damage cannot be added to`)
    const { beScaling: _be, beCap: _cap, elationAtkScaling: _elation, ...rest } = template as Hit & Record<string, unknown>
    return { ...rest, ...scaling, toughnessDmg: 0, recorded: false } as unknown as Hit
  }
  const hit = HitDefinitionBuilder.standardAdditional().damageElement(template.damageElement).recorded(false).build() as Hit
  return Object.assign(hit, scaling, {
    damageType: DamageTag.ADDITIONAL | (template.damageType & DamageTag.MEMO),
    ...(template.sourceEntity !== undefined && { sourceEntity: template.sourceEntity }),
    ...(template.scalingEntity !== undefined && { scalingEntity: template.scalingEntity }),
  })
}

const EXTRA_HIT_ELEMENTS: Record<string, ElementTag> = {
  Physical: ElementTag.Physical,
  Fire: ElementTag.Fire,
  Ice: ElementTag.Ice,
  Lightning: ElementTag.Lightning,
  Wind: ElementTag.Wind,
  Quantum: ElementTag.Quantum,
  Imaginary: ElementTag.Imaginary,
}

/**
 * Characters whose hits Fribbels gives another element than the game does. Trailblazer (Preservation) deals Fire DMG in the text and
 * the ability script; Fribbels' file has `ElementTag.Physical`, so a Fire DMG Boost sphere did nothing for him and a Physical one
 * counted. Of all its character files this is the only such one (searched at 31644d9). Take the
 * entry out once Fribbels has it right.
 */
const ELEMENT_CORRECTIONS: Record<string, ElementTag> = { 8003: ElementTag.Fire, 8004: ElementTag.Fire }

/** Process-wide, once, like `liftUncappedSliders`. */
function correctElements(): void {
  for (const [id, element] of Object.entries(ELEMENT_CORRECTIONS)) {
    const original = characterOptionMapping[id as CharacterId]
    characterOptionMapping[id as CharacterId] = (eidolon, withContent, ex) => {
      const controller = original(eidolon, withContent, ex)
      return {
        ...controller,
        actionDefinition: (action, context) => {
          const abilities = controller.actionDefinition(action, context)
          for (const { hits } of Object.values(abilities)) for (const hit of hits ?? []) (hit as { damageElement: ElementTag }).damageElement = element
          return abilities
        },
      }
    }
  }
}

/**
 * Adds the request's extra hits (K23) to the attacker's actions, through the extension point Fribbels' own light cones use for
 * the same thing (Hidden Shadow pushes a `HitDefinitionBuilder.standardAdditional()` hit onto an action: an `actionModifiers`
 * entry). `generateContext` builds the action list, the hit registers and the stat containers in one pass, and collects the
 * character's modifiers inside it, so a hit cannot be appended afterwards; instead the attacker's controller factory is wrapped
 * for the duration of that one synchronous call and restored in `finally`.
 *
 * Each extra hit is a standard Additional DMG hit (`standardAdditional()`), so it is priced with the attacker's own ATK/HP/DEF,
 * CRIT, element and buffs, including the hit-level buffs aimed at Additional DMG. It is put on the default action of ability
 * kind BREAK (the last default action when there is none): of Fribbels' actions that is the one least likely to carry buffs
 * the damage should not get (its action-level buffs are Break's). The hit is `recorded(false)`, so the host action's own
 * total in `damage` does not change, and the adapter takes it out of the host's hit list and reports it as ability EXTRA.
 * A `CopiedExtraHit` sits on the ability it copies from instead (`copiedHit`).
 */
function withExtraHits<T>(characterId: string, extraHits: readonly ExtraHit[], slot: ExtraHitSlot, run: () => T, superBreak: boolean): T {
  const ids = new Set<string>()
  for (const hit of extraHits) {
    const name = `Extra hit "${hit.id}"`
    if (ids.has(hit.id)) throw new Error(`${name}: the id is used twice in one request`)
    ids.add(hit.id)
    if (hit.damageType === 'ELATION') {
      for (const [field, value] of [['multiple', hit.multiple], ['punchline', hit.punchline], ['minElation', hit.minElation ?? 0]] as const) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${name}: ${field} must be 0 or more, got ${String(value)}`)
      }
      continue
    }
    const copied = hit.damageType === 'SAME' || hit.damageType === 'ADDITIONAL_OF'
    if (!copied && hit.damageType !== 'ADDITIONAL') {
      throw new Error(`${name}: damage type must be 'ADDITIONAL', 'ELATION', 'SAME' or 'ADDITIONAL_OF', got ${String((hit as ExtraHit).damageType)}`)
    }
    if (hit.scalingStat !== 'ATK' && hit.scalingStat !== 'HP' && hit.scalingStat !== 'DEF' && !(copied && hit.scalingStat === 'FLAT')) {
      throw new Error(`${name}: scaling stat must be 'ATK', 'HP' or 'DEF'${copied ? " or 'FLAT'" : ''}, got ${String(hit.scalingStat)}`)
    }
    if (typeof hit.multiple !== 'number' || !Number.isFinite(hit.multiple) || hit.multiple <= 0) {
      throw new Error(`${name}: multiple must be a positive number, got ${String(hit.multiple)}`)
    }
    if (hit.damageType === 'ADDITIONAL' && hit.element !== undefined && !Object.hasOwn(EXTRA_HIT_ELEMENTS, hit.element)) {
      throw new Error(`${name}: unknown element "${String(hit.element)}". Known: ${Object.keys(EXTRA_HIT_ELEMENTS).join(', ')}`)
    }
  }

  const original = characterOptionMapping[characterId as CharacterId]
  if (original === undefined) throw new Error(`Unknown character id "${characterId}"`)
  const modifier = (): ActionModifier => ({
    modify: (action, context, self) => {
      // The attacker's own actions only (a teammate of the same character gets none), and only the default ones.
      if (self.isTeammate || !action.actionIdentifier.startsWith('Default')) return
      extraHits.forEach((extraHit, i) => {
        if (extraHit.damageType !== 'SAME' && extraHit.damageType !== 'ADDITIONAL_OF') return
        if (action.actionType !== extraHit.copyOf.ability || slot.hits[i] !== undefined) return
        const hit = copiedHit(extraHit, action.hits![extraHit.copyOf.hit])
        action.hits!.push(hit)
        slot.hits[i] = hit
      })
      const declared = context.actionDeclarations as string[]
      const breakIndex = declared.indexOf(AbilityKind.BREAK)
      const hostIndex = breakIndex >= 0 ? breakIndex : declared.length - 1
      if (action.actionIndex !== hostIndex) return
      const element = ElementTag[context.element as keyof typeof ElementTag]
      extraHits.forEach((extraHit, i) => {
        if (extraHit.damageType === 'ELATION') {
          const hit = HitDefinitionBuilder.elation()
            .damageType(DamageTag.ELATION)
            .damageElement(element)
            .elationScaling(extraHit.multiple)
            .punchlineStacks(extraHit.punchline)
            .recorded(false)
            .build() as Hit
          if (extraHit.minElation !== undefined) (hit as ElationHit).minElationOverride = extraHit.minElation
          action.hits!.push(hit)
          slot.hits[i] = hit
          return
        }
        if (extraHit.damageType !== 'ADDITIONAL') return
        const builder = HitDefinitionBuilder.standardAdditional()
          .damageElement(extraHit.element !== undefined ? EXTRA_HIT_ELEMENTS[extraHit.element]! : element)
          .recorded(false)
        if (extraHit.scalingStat === 'ATK') builder.atkScaling(extraHit.multiple)
        else if (extraHit.scalingStat === 'HP') builder.hpScaling(extraHit.multiple)
        else builder.defScaling(extraHit.multiple)
        const hit = builder.build() as Hit
        action.hits!.push(hit)
        slot.hits[i] = hit
      })
      if (superBreak) {
        slot.superBreak = superBreakHit(element)
        action.hits!.push(slot.superBreak)
      }
    },
  })
  characterOptionMapping[characterId as CharacterId] = (eidolon, withContent, ex) => {
    const controller = original(eidolon, withContent, ex)
    const base = controller.actionModifiers
    return { ...controller, actionModifiers: () => [...base(), modifier()] }
  }
  try {
    const result = run()
    const added = extraHits.filter((_hit, i) => slot.hits[i] !== undefined).length
    if (added !== extraHits.length || superBreak !== (slot.superBreak !== undefined)) {
      throw new Error(`Extra hits were not added to the attacker's default actions (added ${added} of ${extraHits.length}; missing: ${extraHits.filter((_hit, i) => slot.hits[i] === undefined).map((h) => h.id).join(', ') || 'none'})`)
    }
    return result
  } finally {
    characterOptionMapping[characterId as CharacterId] = original
  }
}

/**
 * NouSR stat to Fribbels' stat key (config/statsConfig.ts, `newStatsConfig`; keys.ts: `StatKey`).
 * Percent stats of ATK, HP, DEF and SPD are separate keys from the flat ones.
 */
const INJECTED_STAT_KEYS: Record<InjectedStat, number> = {
  DMG_PERCENT: StatKey.BOOST,
  CRIT_RATE: StatKey.CR,
  CRIT_DMG: StatKey.CD,
  RES_PEN: StatKey.RES_PEN,
  DEF_PEN: StatKey.DEF_PEN,
  VULNERABILITY: StatKey.VULNERABILITY,
  TRUE_DMG: StatKey.TRUE_DMG_MODIFIER,
  FINAL_DMG: StatKey.FINAL_DMG_BOOST,
  BREAK_EFFECT: StatKey.BE,
  ELATION: StatKey.ELATION,
  MERRYMAKE: StatKey.MERRYMAKING,
  EFFECT_HIT_RATE: StatKey.EHR,
  ATK_PERCENT: StatKey.ATK_P,
  HP_PERCENT: StatKey.HP_P,
  DEF_PERCENT: StatKey.DEF_P,
  SPD_PERCENT: StatKey.SPD_P,
  ATK: StatKey.ATK,
  HP: StatKey.HP,
  DEF: StatKey.DEF,
  SPD: StatKey.SPD,
  UNCONVERTIBLE_ATK: StatKey.UNCONVERTIBLE_ATK_BUFF,
  UNCONVERTIBLE_HP: StatKey.UNCONVERTIBLE_HP_BUFF,
  UNCONVERTIBLE_DEF: StatKey.UNCONVERTIBLE_DEF_BUFF,
  UNCONVERTIBLE_SPD: StatKey.UNCONVERTIBLE_SPD_BUFF,
  UNCONVERTIBLE_CRIT_RATE: StatKey.UNCONVERTIBLE_CR_BUFF,
  UNCONVERTIBLE_CRIT_DMG: StatKey.UNCONVERTIBLE_CD_BUFF,
  UNCONVERTIBLE_BREAK_EFFECT: StatKey.UNCONVERTIBLE_BE_BUFF,
  UNCONVERTIBLE_EFFECT_HIT_RATE: StatKey.UNCONVERTIBLE_EHR_BUFF,
}

/** NouSR damage type to Fribbels' `DamageTag` (config/tag.ts). */
const INJECTED_DAMAGE_TAGS: Record<InjectedDamageType, DamageTag> = {
  BASIC: DamageTag.BASIC,
  SKILL: DamageTag.SKILL,
  ULT: DamageTag.ULT,
  FUA: DamageTag.FUA,
  DOT: DamageTag.DOT,
  BREAK: DamageTag.BREAK,
  SUPER_BREAK: DamageTag.SUPER_BREAK,
  MEMO: DamageTag.MEMO,
  ADDITIONAL: DamageTag.ADDITIONAL,
  ELATION: DamageTag.ELATION,
  ASSIST: DamageTag.ASSIST,
}

/**
 * Adds the request's injected buffs to every action's precomputed stats, after `generateContext` and
 * before the simulation reads them (`simulateBuild` copies `action.precomputedStats` in with
 * `setPrecompute`, simulateBuild.ts:160 and :221, on both the benchmark and the scanned-relic path).
 * This is the same call Fribbels' own characters make: `x.buff(stat, value, x.targets(..).source(..))`.
 *
 * A stat Fribbels keeps only per action (the percent stats, the UNCONVERTIBLE_* companions) cannot
 * take a damage type filter: `internalBuff` throws for it (computedStatsContainer.ts:511-519), so that
 * is checked here and named. An ability kind filter works on every stat (computedStatsContainer.ts:490).
 */
function injectBuffs(context: ReturnType<typeof generateContext>, buffs: readonly InjectedBuff[]): void {
  const abilityKinds = new Set<string>(Object.values(AbilityKind))
  const resolved = buffs.map((buff) => {
    const name = describeBuff(buff)
    const key = Object.hasOwn(INJECTED_STAT_KEYS, buff.stat) ? INJECTED_STAT_KEYS[buff.stat] : undefined
    if (key === undefined) {
      throw new Error(`Injected buff ${name}: unknown stat "${String(buff.stat)}". Known: ${Object.keys(INJECTED_STAT_KEYS).join(', ')}`)
    }
    if (typeof buff.value !== 'number' || !Number.isFinite(buff.value)) {
      throw new Error(`Injected buff ${name}: value must be a finite number, got ${String(buff.value)}`)
    }
    if (buff.target !== 'self' && buff.target !== 'team' && buff.target !== 'selfAndMemosprite') {
      throw new Error(`Injected buff ${name}: target must be 'self', 'team' or 'selfAndMemosprite', got ${String(buff.target)}`)
    }
    if (buff.abilityKind !== undefined && !abilityKinds.has(buff.abilityKind)) {
      throw new Error(`Injected buff ${name}: unknown ability kind "${buff.abilityKind}". Known: ${[...abilityKinds].join(', ')}`)
    }
    let damageTag: DamageTag | undefined
    if (buff.damageType !== undefined) {
      damageTag = Object.hasOwn(INJECTED_DAMAGE_TAGS, buff.damageType) ? INJECTED_DAMAGE_TAGS[buff.damageType] : undefined
      if (damageTag === undefined) {
        throw new Error(`Injected buff ${name}: unknown damage type "${String(buff.damageType)}". Known: ${Object.keys(INJECTED_DAMAGE_TAGS).join(', ')}`)
      }
      if (AToHKey[key as keyof typeof AToHKey] === undefined) {
        throw new Error(
          `Injected buff ${name}: Fribbels keeps ${buff.stat} per action, not per hit, so it cannot be limited to a damage type. ` +
            'Limit it by abilityKind instead, or drop the filter.',
        )
      }
    }
    return { buff, key, damageTag }
  })

  for (const { buff, key, damageTag } of resolved) {
    if (buff.value === 0) continue
    const target = buff.target === 'team' ? TargetTag.FullTeam : buff.target === 'selfAndMemosprite' ? TargetTag.SelfAndMemosprite : TargetTag.SelfAndPet
    for (const action of context.allActions) {
      const x = action.precomputedStats
      // The builder is one shared object that `x.targets` resets, so each filter is chained fresh.
      let config = x.targets(target) as any
      if (buff.abilityKind !== undefined) config = config.actionKind(buff.abilityKind)
      if (damageTag !== undefined) config = config.damageType(damageTag)
      x.buff(key as any, buff.value, config.source(Source.NONE))
    }
  }
}

function describeBuff(buff: InjectedBuff): string {
  const { label, ...rest } = buff
  return `${label !== undefined ? `"${label}" ` : ''}${JSON.stringify(rest)}`
}

function simulateBenchmark(form: Form, build: BenchmarkBuild, context: ReturnType<typeof generateContext>) {
  const simulation = {
    simType: StatSimTypes.SubstatRolls,
    request: {
      simRelicSet1: build.relicSet1,
      simRelicSet2: build.relicSet2,
      simOrnamentSet: build.ornamentSet,
      simBody: build.body,
      simFeet: build.feet,
      simPlanarSphere: build.planarSphere,
      simLinkRope: build.linkRope,
      stats: build.substatRolls,
    },
  } as Simulation

  // K14d: roll values go in only when the build sets them; Fribbels' own defaults (1, 2.6) stay otherwise.
  // (Spreading an undefined would overwrite its default.)
  const params = {
    ...(build.rollQuality !== undefined && { quality: build.rollQuality }),
    ...(build.speedRollValue !== undefined && { speedRollValue: build.speedRollValue }),
  }
  const result = runStatSimulations([simulation], form, context, params)[0]!
  return { x: result.x, actionDamage: result.actionDamage }
}

function unitForm(unit: KernelUnit, asTeammate: boolean): Form {
  const metadata = getGameMetadata()
  if (!(unit.characterId in metadata.characters)) throw new Error(`Unknown character id "${unit.characterId}"`)
  if (!(unit.lightConeId in metadata.lightCones)) throw new Error(`Unknown light cone id "${unit.lightConeId}"`)

  const form = generateFullDefaultForm(
    unit.characterId as CharacterId,
    unit.lightConeId as LightConeId,
    unit.eidolon,
    unit.superimposition,
    asTeammate,
    unit.ex ?? 0,
  )
  const role = asTeammate ? 'teammate' : 'attacker'
  const ranges = sliderRanges(unit, asTeammate)
  overlay(form.characterConditionals, unit.characterConditionals, `character ${unit.characterId} as ${role}`, ranges.character)
  overlay(form.lightConeConditionals, unit.lightConeConditionals, `light cone ${unit.lightConeId} as ${role}`, ranges.lightCone)
  return form
}

function teammateForm(teammate: KernelTeammate): Teammate {
  // Fribbels' own tests pass a full default form in the teammate slot; do the same.
  const form = unitForm(teammate, true) as Form & Teammate
  if (teammate.teamRelicSet !== undefined) form.teamRelicSet = teammate.teamRelicSet
  if (teammate.teamOrnamentSet !== undefined) form.teamOrnamentSet = teammate.teamOrnamentSet
  return form
}

/**
 * Fribbels ignores a conditional it does not know, which would hide a typo as wrong damage. It also clamps a slider's value to the
 * slider's range without a word (`generateComboConditionals`, comboInitializers.ts), which would hide a stack count past its cap
 * the same way. Both are errors here.
 */
function overlay(defaults: ConditionalValues, overrides: ConditionalValues | undefined, owner: string, ranges: SliderRanges): void {
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (!(key in defaults)) {
      throw new Error(`Unknown conditional "${key}" for ${owner}. Known: ${Object.keys(defaults).join(', ') || '(none)'}`)
    }
    const range = ranges.get(key)
    // The allowance is for float noise in stacks added up from fractions (expected values).
    if (range && typeof value === 'number' && !(value >= range.min - 1e-9 && value <= range.max + 1e-9)) {
      throw new Error(`Conditional "${key}" for ${owner} is ${value}, outside Fribbels' range ${range.min} to ${range.max} (it would clamp it silently)`)
    }
    defaults[key] = value
  }
}

type SliderRanges = ReadonlyMap<string, { min: number; max: number }>

/**
 * Amounts the game does not cap, whose slider maximum in Fribbels is only the length of the slider in its UI: Punchline (100 or 200,
 * depending on the character; a fixed Aha Instant at Aeon ★ Aha's E6 alone counts 100), Yao Guang's Elation (200%), the party's Max HP
 * for Tribbie (50,000), and a teammate's live stat that a buff is a share of (Fu Xuan's Max HP, 10,000: Hyacine at E6 takes her past
 * it). Fribbels multiplies each of these and the text names no maximum. A slider whose top IS the game's cap stays (Black Swan's Effect
 * Hit Rate, 120%).
 */
const UNCAPPED_SLIDERS = new Set([
  'sourceAtk', 'cyreneHp', 'memCDValue', 'teammateATKValue', 'teammateBeValue', 'teammateCDValue', 'teammateHPValue', 'teammateSPDValue',
  'alliesMaxHp', 'punchlineStacks', 'certifiedBangerStacks', 'teammateCertifiedBangerStacks', 'teammateElationValue', 'highestAllyPartyTrick',
])

/** Takes the maximum off those sliders in every character's controller. Process-wide, once, like the registries it changes. */
function liftUncappedSliders(): void {
  const lift = (items: ContentItem[]): ContentItem[] =>
    items.map((item) => (item.formItem === 'slider' && UNCAPPED_SLIDERS.has(item.id) ? { ...item, max: Infinity } : item))
  for (const id of Object.keys(characterOptionMapping) as CharacterId[]) {
    const original = characterOptionMapping[id]
    characterOptionMapping[id] = (eidolon, withContent, ex) => {
      const controller = original(eidolon, withContent, ex)
      const teammateContent = controller.teammateContent
      return {
        ...controller,
        content: () => lift(controller.content()),
        ...(teammateContent && { teammateContent: () => lift(teammateContent()) }),
      }
    }
  }
}

const rangeCache = new Map<string, { character: SliderRanges; lightCone: SliderRanges }>()

/** The ranges of a unit's sliders, from the same content lists Fribbels clamps by. */
function sliderRanges(unit: KernelUnit, asTeammate: boolean): { character: SliderRanges; lightCone: SliderRanges } {
  const key = [unit.characterId, unit.eidolon, unit.ex ?? 0, unit.lightConeId, unit.superimposition, asTeammate].join('|')
  const cached = rangeCache.get(key)
  if (cached) return cached
  const { characters, lightCones } = getGameMetadata()
  const { path, element } = characters[unit.characterId as CharacterId]
  const lightConePath = lightCones[unit.lightConeId as LightConeId].path
  const ranges = (controller: Pick<CharacterConditionalsController, 'content' | 'teammateContent'>): SliderRanges => {
    const items = asTeammate ? (controller.teammateContent?.() ?? []) : controller.content()
    return new Map(items.flatMap((i) => (i.formItem === 'slider' ? [[i.id, { min: i.min ?? -Infinity, max: i.max ?? Infinity }] as const] : [])))
  }
  const found = {
    character: ranges(characterOptionMapping[unit.characterId as CharacterId](unit.eidolon, false, unit.ex ?? 0)),
    lightCone: ranges(LightConeConditionalsResolver.get({
      lightCone: unit.lightConeId,
      lightConeSuperimposition: unit.superimposition,
      lightConePath,
      path,
      element,
      characterId: unit.characterId as CharacterId,
    })),
  }
  rangeCache.set(key, found)
  return found
}
