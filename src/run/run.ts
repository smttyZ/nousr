import type { BattleResult, BattleSetup, MemberSetup } from '../battle/battle'
import { TurnLimitError } from '../engine/timeline'
import { Battle } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import { lightConeWithoutBehaviour } from '../equipment/equipment'
import { EQUIPMENT, type EquipmentRegistry, resolveEquipment } from '../equipment/index'
import { lightConePath } from '../equipment/lightConePaths'
import { ENEMY_PROFILE_DIR, type EnemyProfile, loadEnemyProfile } from '../enemy/profile'
import type { KernelBuild, KernelUnit, ScannedRelic, ScenarioKernel } from '../kernel/types'
import { KITS, kitFor, type RegisteredKit } from '../kits/index'
import { PERIODS, type PeriodModule, type PeriodRegistry, resolvePeriod } from '../periods/index'
import type { Kit } from '../kits/kit'
import { type AbilityKey, describeBelowMax, LevelView, loadLevelTable, lockedMinorPoints, maxLevels } from '../levels/levels'
import type { Member, Scenario, Team } from '../scenario/types'
import { listProblems } from '../scenario/error'
import { KIT_OPTION_SCHEMAS } from '../scenario/kitOptions'
import { loadStandardBuild, resolveStandardBuild, type StandardBuildReport, StandardBuildError } from '../standard/index'
import type { RunWarning } from './warnings'

/**
 * Turns a loaded scenario into battles and runs them: one battle per team and enemy count
 * (DESIGN.md, decision 1 and S1).
 *
 * Where each member's numbers come from:
 * - Kernel character id: the game id plus `ability_version`, mapped by the kernel (S2).
 * - Kit: the registry in src/kits/index.ts, by game id.
 * - Out-of-combat stats (max HP, DEF, SPD, Energy Regeneration Rate): the kernel's basic stats for
 *   the member's character, light cone and build. In-combat changes come from kits and modifiers.
 *   The timeline scales SPD% buffs from `baseSpd`; the build's own SPD% is already folded into the
 *   basic SPD, so `spdFlat` is basic SPD minus base SPD. That is the same total either way, since
 *   SPD% only ever scales base SPD.
 * - Kit version (K13): the kernel's id says which ability version the scenario resolved to (no
 *   `ability_version` means the newest the kernel has). The kit must list that version in `abilityVersions`.
 * - Light cone and relic sets: id and superimposition go to the kernel, and each item's equipment module
 *   (src/equipment, K4) is resolved from `options.equipment`. An item with no module stops the run: the
 *   kernel's defaults would count its conditional buffs as always on. A light cone for another Path than the wearer's gives its base
 *   stats only, with a `light-cone-path-mismatch` note.
 * - Relics: `"standard"` is the character's file in data/standard-builds (K14b), read by src/standard,
 *   with the member's `standard_build` override applied (K14c). The build goes to the kernel with K14d's
 *   average roll values, and `TeamRun.standardBuilds` echoes the split actually used. The kernel's own
 *   out-of-combat SPD is read for the file's SPD target (K14e); a build that ends below it carries an
 *   `spd-target-missed` warning (K14f). `options.standardBuild` replaces all of this for a caller that
 *   supplies the build itself (the tests with a fake kernel). Scanned relics
 *   (`"equipped"` or a list) go to the kernel as they are in the scan file and its importer reads
 *   them (K5). A scan file's SPD is exact only when the scanner writes exact values
 *   (`ScenarioKernel.scanSource`); otherwise the result carries a `spd-may-be-understated` warning naming
 *   each member whose relics have an SPD substat, since the game shows SPD rounded down and each such
 *   substat can hide just under 1 SPD.
 * - Warnings are records (K19, src/run/warnings.ts).
 */

/** Everything needed to pick a member's standard build. */
export interface StandardBuildRequest {
  /** The kernel's character id, after the ability version is applied. */
  characterId: string
  unit: KernelUnit
  member: Member
  team: Team
  scenario: Scenario
}

export type StandardBuildSource = (request: StandardBuildRequest) => KernelBuild

/** The split a `"standard"` member ran with. */
export interface MemberStandardBuild {
  member: string
  report: StandardBuildReport
}

export interface RunOptions {
  kernel: ScenarioKernel
  /**
   * Replaces the standard-build files for members on `"standard"` relics: the caller supplies the kernel build
   * itself, and there is no report or SPD check. For tests with a fake kernel. Without it, the files in
   * `standardBuildDir` are used.
   */
  standardBuild?: StandardBuildSource
  /** Where standard-build files are read from. Defaults to data/standard-builds. */
  standardBuildDir?: string
  /** Defaults to the kits in src/kits/index.ts. */
  kits?: ReadonlyMap<string, RegisteredKit>
  /** Light cone and set modules. Defaults to the registry in src/equipment/index.ts. */
  equipment?: EquipmentRegistry
  /** Period modules by id. Defaults to the registry in src/periods/index.ts. */
  periods?: PeriodRegistry
  /** Where enemy profiles are read from. Defaults to data/enemies. */
  profileDir?: string
  /**
   * Overrides the account scan's `source` ('HSR-Scanner', 'reliquary_archiver'), which the loaded
   * scenario carries when it has an account. With neither (relic objects given inline, no account),
   * relics are read as HSR-Scanner's, whose SPD is not verified, and the warning says so.
   */
  scanSource?: string
}

/** What a run says about its own numbers (K19). */
export type RunWarnings = RunWarning[]

/** A team ready to run, with what to tell the user about it. */
export interface TeamPlan {
  setup: BattleSetup
  warnings: RunWarnings
  /** One per member on `"standard"` relics (none when `options.standardBuild` supplies them). */
  standardBuilds: MemberStandardBuild[]
  /** One per member whose kit takes options (K25, K26). */
  kitOptions: MemberKitOptions[]
  /** One per member: whether the technique was used before the battle (K31). */
  techniques: MemberTechnique[]
  /** One per member that has levels (K15): the ability levels and traces the battle ran with. */
  levels: MemberLevelsEcho[]
}

/** The levels a member ran with (K15), for the result file. */
export interface MemberLevelsEcho {
  member: string
  /** `'scan'`: read from the account scan; `'max'`: everything at maximum; `'scenario'`: the member's `levels` object decided something. */
  source: 'scan' | 'max' | 'scenario'
  /** Total in-game level per ability the character has. */
  abilities: Partial<Record<AbilityKey, number>>
  /** The same, at maximum for the member's eidolon. */
  maxAbilities: Partial<Record<AbilityKey, number>>
  /** B1..B3 and S1..S10, true = unlocked. */
  majorTraces: boolean[]
  minorTraces: boolean[]
}

/** Whether a member used their technique, and whether the scenario said so for this member or the battle default decided. */
export interface MemberTechnique {
  member: string
  used: boolean
  /** True when the member's own `technique` decided; false when `battle.start.techniques` did. */
  given: boolean
}

/** The kit options a member ran with (defaults filled in), and which of them came from defaults. */
export interface MemberKitOptions {
  member: string
  options: Record<string, unknown>
  /** Option names the scenario left out, so their schema default (or the kit's computed default) was used. */
  defaulted: string[]
}

/** What a member actually ran with, that the scenario alone does not say (for the result file, results-format decision 10). */
export interface MemberRunInfo {
  member: string
  /** The ability version the kernel resolved: 0 = the original kit, n = buffed version n. */
  abilityVersion: number
  /** Out-of-combat stats the timeline started from (`MemberSetup.stats`; SPD is base plus flat). */
  spd: number
  hp: number
  def: number
  /** Energy Regeneration Rate bonus as the kernel reports it (0.194 = +19.4%). */
  err: number
  effectRes: number
}

export interface TeamRun {
  team: string
  enemyCount: number
  result: BattleResult
  /**
   * The team's setup warnings (the same for every enemy count, with `team` set), then the battle's own
   * (`BattleResult.warnings`) with `team` and `enemyCount` set.
   */
  warnings: RunWarnings
  /** The relics each `"standard"` member ran with: the split used, and any re-split moves (K14c). */
  standardBuilds: MemberStandardBuild[]
  /** The kit options each member ran with (K25, K26). */
  kitOptions: MemberKitOptions[]
  /** Which members used their technique before the battle (K31). */
  techniques: MemberTechnique[]
  /** The ability levels and traces each member with a level table ran with (K15). */
  levels: MemberLevelsEcho[]
  /** One per member, in team order: the stats and ability version the battle started from. */
  members: MemberRunInfo[]
}

/** Everything that stops a team from being run, reported together. */
export class RunError extends Error {
  constructor(readonly problems: string[]) {
    super(`Cannot run the scenario:\n${listProblems(problems)}`)
    this.name = 'RunError'
  }
}

/**
 * Runs every team at every enemy count the scenario asks for, teams in file order. Every team is
 * checked before any battle starts, and all problems are reported together.
 */
export function runScenario(scenario: Scenario, options: RunOptions): TeamRun[] {
  const profile = loadProfile(scenario, options)
  const planned: { team: string, enemyCount: number, plan: TeamPlan }[] = []
  const problems: string[] = []
  for (const team of scenario.teams) {
    for (const enemyCount of scenario.enemies.counts) {
      try {
        planned.push({ team: team.id, enemyCount, plan: buildSetup(scenario, team, enemyCount, profile, options) })
      } catch (cause) {
        if (!(cause instanceof RunError)) throw cause
        problems.push(...cause.problems)
      }
    }
  }
  if (problems.length > 0) throw new RunError([...new Set(problems)])
  return planned.map(({ team, enemyCount, plan }) => {
    const result = runBattle(plan.setup, team)
    return {
      team,
      enemyCount,
      result,
      warnings: [...plan.warnings, ...result.warnings.map((w): RunWarning => ({ ...w, team, enemyCount }))],
      standardBuilds: plan.standardBuilds,
      kitOptions: plan.kitOptions,
      techniques: plan.techniques,
      levels: plan.levels,
      members: plan.setup.members.map((m): MemberRunInfo => ({
        member: m.key,
        abilityVersion: abilityVersionOf(m.kernel.unit.characterId),
        spd: m.stats.baseSpd + (m.stats.spdFlat ?? 0),
        hp: m.stats.maxHp,
        def: m.stats.def,
        err: m.stats.energyRegen ?? 0,
        effectRes: m.stats.effectRes ?? 0,
      })),
    }
  })
}

/** Runs one team of the scenario against `enemyCount` enemies. `runScenario` also returns the warnings. */
export function runTeam(scenario: Scenario, team: Team | string, enemyCount: number, options: RunOptions): BattleResult {
  return runBattle(buildBattleSetup(scenario, team, enemyCount, options), typeof team === 'string' ? team : team.id)
}

/** The battle one team of the scenario fights against `enemyCount` enemies, without running it. */
export function buildBattleSetup(
  scenario: Scenario,
  team: Team | string,
  enemyCount: number,
  options: RunOptions,
): BattleSetup {
  return planTeam(scenario, team, enemyCount, options).setup
}

/** Like `buildBattleSetup`, with the warnings for the team. */
export function planTeam(scenario: Scenario, team: Team | string, enemyCount: number, options: RunOptions): TeamPlan {
  return buildSetup(scenario, findTeam(scenario, team), enemyCount, loadProfile(scenario, options), options)
}

function runBattle(setup: BattleSetup, team: string): BattleResult {
  return withPolicyErrors(team, () => new Battle(setup).run())
}

/** Sets the battle up without running it, so a policy that names something that does not exist is found (`nousr validate`). */
export function checkPlan(plan: TeamPlan, team: string): void {
  withPolicyErrors(team, () => new Battle(plan.setup))
}

/** Problems with the scenario that only show in a battle, reported as such and not as a bug in NouSR. Exported for the tests. */
export function withPolicyErrors<T>(team: string, battle: () => T): T {
  try {
    return battle()
  } catch (cause) {
    if (cause instanceof PolicyError) throw new RunError([`team "${team}": ${cause.message}`])
    // Either a SPD far beyond the game's, or a bug in a kit. The message says both, because the battle cannot tell them apart.
    if (cause instanceof TurnLimitError) throw new RunError([`team "${team}": ${cause.message}`])
    throw cause
  }
}

function findTeam(scenario: Scenario, team: Team | string): Team {
  if (typeof team !== 'string') return team
  const found = scenario.teams.find((t) => t.id === team)
  if (!found) throw new RunError([`no team "${team}" in the scenario (teams: ${scenario.teams.map((t) => t.id).join(', ')})`])
  return found
}

function loadProfile(scenario: Scenario, options: RunOptions): EnemyProfile {
  return loadEnemyProfile(scenario.enemies.profile, options.profileDir ?? ENEMY_PROFILE_DIR)
}

function buildSetup(
  scenario: Scenario,
  team: Team,
  enemyCount: number,
  profile: EnemyProfile,
  options: RunOptions,
): TeamPlan {
  const problems: string[] = []
  const warnings: RunWarnings = []
  const standardBuilds: MemberStandardBuild[] = []
  if (!Number.isInteger(enemyCount) || enemyCount < 1 || enemyCount > 5) {
    problems.push(`enemy count must be a whole number from 1 to 5, got ${enemyCount}`)
  }
  let period: PeriodModule | undefined
  if (scenario.battle.period !== null) {
    period = attempt(() => resolvePeriod(scenario.battle.period!, options.periods ?? PERIODS), 'battle.period', problems)
  }

  const members: MemberSetup[] = []
  const levelEchoes: MemberLevelsEcho[] = []
  for (const member of team.members) {
    const setup = memberSetup(scenario, team, member, options, problems, warnings, standardBuilds, levelEchoes)
    if (setup) members.push(setup)
  }
  if (period?.check) {
    problems.push(...period.check(members).map((p) => `team "${team.id}", period "${period.id}": ${p}`))
  }
  if (problems.length > 0) throw new RunError(problems)

  return {
    setup: {
      members,
      policy: team.policy,
      profile,
      enemyCount,
      weaknesses: scenario.enemies.weaknesses,
      cycles: scenario.battle.cycles,
      start: { ...scenario.battle.start },
      kernel: options.kernel,
      ...(period !== undefined && { period }),
    },
    warnings,
    standardBuilds,
    techniques: team.members.map((m): MemberTechnique => ({ member: m.key, used: m.technique, given: m.techniqueGiven })),
    levels: levelEchoes,
    kitOptions: team.members.flatMap((m): MemberKitOptions[] => (m.kitOptions === undefined ? [] : [kitOptionsEcho(m)])),
  }
}

function kitOptionsEcho(member: Member): MemberKitOptions {
  const given = new Set(member.kitOptionsGiven ?? [])
  const names = Object.keys(KIT_OPTION_SCHEMAS.get(member.character)?.properties ?? {}).filter((k) => k !== 'notes')
  return { member: member.key, options: { ...member.kitOptions }, defaulted: names.filter((k) => !given.has(k)) }
}

function memberSetup(
  scenario: Scenario,
  team: Team,
  member: Member,
  options: RunOptions,
  problems: string[],
  warnings: RunWarnings,
  standardBuilds: MemberStandardBuild[],
  levelEchoes: MemberLevelsEcho[],
): MemberSetup | undefined {
  const at = `team "${team.id}", member "${member.key}"`
  const before = problems.length

  const kit = attempt(() => kitFor(member.character, options.kits ?? KITS, member.kitOptions), at, problems)
  if (kit && kit.characterId !== member.character) {
    problems.push(`${at}: the kit registered for ${member.character} is for character ${kit.characterId}`)
  }
  const characterId = attempt(() => options.kernel.characterId(member.character, member.abilityVersion), at, problems)
  if (kit && characterId !== undefined) {
    const version = abilityVersionOf(characterId)
    const implemented = kit.abilityVersions
    const asked = member.abilityVersion === undefined ? `the newest version the kernel has (${version})` : `ability_version ${version}`
    if (implemented === undefined) {
      problems.push(`${at}: the kit for ${member.character} does not say which ability versions it implements`)
    } else if (!implemented.includes(version)) {
      problems.push(
        `${at}: the scenario asks for ${asked} of character ${member.character}, but its kit implements ` +
          `version${implemented.length === 1 ? '' : 's'} ${implemented.join(', ')} only`,
      )
    }
  }

  if (problems.length > before) return undefined

  const unit: KernelUnit = {
    characterId: characterId!,
    eidolon: member.eidolon,
    ex: member.affinitiveEidolon ? 1 : 0,
    lightConeId: member.lightCone.id,
    superimposition: member.lightCone.superimposition,
  }
  const levels = levelsFor(member, kit!, abilityVersionOf(characterId!), team, unit, warnings, levelEchoes, at, problems)
  if (problems.length > before) return undefined
  let build: KernelBuild | undefined
  if (member.relics !== 'standard') {
    const relics = member.relics
    build = attempt(() => scannedBuild(relics, team.id, member.key, scenario.scanSource, options, warnings), at, problems)
  } else if (options.standardBuild) {
    build = attempt(() => options.standardBuild!({ characterId: characterId!, unit, member, team, scenario }), at, problems)
  } else {
    build = standardBuildFor(member, team, unit, abilityVersionOf(characterId!), options, at, problems, warnings, standardBuilds)
  }
  if (!build) return undefined
  const resolved = attempt(() => resolveEquipment(unit, build, options.equipment ?? EQUIPMENT), at, problems)
  if (!resolved) return undefined
  const conePath = lightConePath(unit.lightConeId)
  let equipment = resolved
  if (conePath !== undefined && conePath !== kit!.path) {
    const { id, name } = resolved.lightCone
    equipment = { ...resolved, lightCone: lightConeWithoutBehaviour({ id, name, reason: `for ${conePath}, worn by ${kit!.path}` }) }
    warnings.push({
      severity: 'info',
      code: 'light-cone-path-mismatch',
      message: `${name} is a ${conePath} light cone and the wearer is on the Path of ${kit!.path}, so only its base stats count, not its passive.`,
      team: team.id,
      member: member.key,
    })
  }
  const basic = attempt(() => options.kernel.basicStats(unit, build), at, problems)
  if (!basic) return undefined

  return {
    key: member.key,
    kit: kit!,
    eidolon: member.eidolon,
    affinitiveEidolon: member.affinitiveEidolon,
    ...(levels !== undefined && { levels }),
    technique: member.technique,
    stats: {
      maxHp: basic.HP,
      def: basic.DEF,
      baseSpd: basic.baseSPD,
      spdFlat: basic.SPD - basic.baseSPD,
      energyRegen: basic.ERR,
      effectRes: basic.RES,
    },
    kernel: { unit, build },
    equipment,
  }
}

/**
 * The member's ability levels and traces (K15) as the view its kit reads. Sets the kernel unit's locked minor traces, echoes the
 * levels used, and warns for what is below maximum but not followed by the kit (`levels-not-modelled`, K15a) and for a scan that
 * has no levels for this character (`levels-scan-missing`). Undefined for a member without levels (no table for the character).
 */
function levelsFor(
  member: Member,
  kit: Kit,
  abilityVersion: number,
  team: Team,
  unit: KernelUnit,
  warnings: RunWarnings,
  echoes: MemberLevelsEcho[],
  at: string,
  problems: string[],
): LevelView | undefined {
  const levels = member.levels
  if (levels === undefined) return undefined
  const table = loadLevelTable(member.character, abilityVersion)
  if (table === undefined || levels.abilityVersion !== table.ability_version) {
    problems.push(
      `${at}: the levels were checked against ability version ${levels.abilityVersion} of character ${member.character}, ` +
        `but the run uses version ${abilityVersion}` + (table === undefined ? ', which has no level table' : ''),
    )
    return undefined
  }
  const locked = lockedMinorPoints(table, levels)
  if (locked.length > 0) unit.deactivatedTraces = locked

  const modelled = kit.levelsModelled
  const unmodelled = describeBelowMax(table, levels, member.eidolon, (kind) => {
    if (kind === 'minor') return false
    if (/^B[1-3]$/.test(kind)) return !(modelled?.majorTraces ?? []).includes(Number(kind.slice(1)) as 1 | 2 | 3)
    return !(modelled?.abilities ?? []).includes(kind as AbilityKey)
  })
  if (unmodelled.length > 0) {
    warnings.push({
      severity: 'warning',
      code: 'levels-not-modelled',
      message:
        `${unmodelled.join('; ')}. The kit for character ${member.character} does not follow ` +
        `${unmodelled.length === 1 ? 'this' : 'these'} yet (K15a), so ${unmodelled.length === 1 ? 'it runs' : 'they run'} at full strength` +
        ' and the damage is overstated.',
      team: team.id,
      member: member.key,
    })
  }
  if (levels.scanMissing) {
    warnings.push({
      severity: 'info',
      code: 'levels-scan-missing',
      message: 'The account scan has no ability or trace levels for this character, so everything runs at maximum. Set "levels" on the member to state them.',
      team: team.id,
      member: member.key,
    })
  }
  const max = maxLevels(table, member.eidolon)
  echoes.push({
    member: member.key,
    source: levels.source,
    abilities: { ...levels.abilities },
    maxAbilities: { ...max.abilities },
    majorTraces: [...levels.majorTraces],
    minorTraces: [...levels.minorTraces],
  })
  return new LevelView(table, levels, member.eidolon)
}

/** The ability version in a kernel character id: '1006b1' is version 1, '1308' is version 0. */
function abilityVersionOf(kernelId: string): number {
  const buffed = /b(\d+)$/.exec(kernelId)
  return buffed ? Number(buffed[1]) : 0
}

/**
 * The member's scanned relics as a kernel build, and the SPD warning when the scanner's SPD is not
 * verified. Throws when the kernel does not read the scan source.
 */
/**
 * The member's standard build (K14b): the character's file with the member's override, checked against the
 * kernel's own out-of-combat SPD. Every problem is reported on its own line, naming the file and the rule.
 */
function standardBuildFor(
  member: Member,
  team: Team,
  unit: KernelUnit,
  abilityVersion: number,
  options: RunOptions,
  at: string,
  problems: string[],
  warnings: RunWarnings,
  standardBuilds: MemberStandardBuild[],
): KernelBuild | undefined {
  try {
    const file = loadStandardBuild(member.character, abilityVersion, { ...(options.standardBuildDir !== undefined && { dir: options.standardBuildDir }) })
    const { build, report } = resolveStandardBuild(file, {
      ...(member.standardBuild !== undefined && { override: member.standardBuild }),
      spd: (candidate) => options.kernel.basicStats(unit, candidate).SPD,
    })
    standardBuilds.push({ member: member.key, report })
    const spd = report.spd
    if (spd?.missedBy !== undefined) {
      const swapped = report.swaps.map((s) => `${s.slot} ${s.from} -> ${s.to}`)
      const after = swapped.length > 0 ? ` after the main-stat change (${swapped.join(', ')})` : ''
      const head = `The standard build's SPD target ${spd.target} is missed by ${spd.missedBy.toFixed(2)}: the build has ${spd.outOfCombat.toFixed(2)} out of combat${after}. `
      const tail = report.spdSolved
        ? `No number of distributed SPD rolls reaches it, so the build runs with ${report.spdSolved.usedRolls} (K32, K14f).`
        : `The distributed rolls were not re-solved for it (${report.path === 'explicit' ? 'the scenario gave the split' : "the file's SPD rolls stay as they are"}, K14f).`
      warnings.push({
        severity: 'warning',
        code: 'spd-target-missed',
        message: head + tail,
        team: team.id,
        member: member.key,
      })
    }
    return build
  } catch (cause) {
    if (cause instanceof StandardBuildError) problems.push(...cause.problems.map((p) => `${at}: ${p}`))
    else problems.push(`${at}: ${(cause as Error).message}`)
    return undefined
  }
}

function scannedBuild(
  relics: ScannedRelic[],
  team: string,
  member: string,
  accountSource: string | undefined,
  options: RunOptions,
  warnings: RunWarnings,
): KernelBuild {
  const given = options.scanSource ?? accountSource
  const source = given ?? UNKNOWN_SOURCE_FALLBACK
  const { speedVerified } = options.kernel.scanSource(source)
  if (!speedVerified) {
    const spdSubstats = relics.reduce((n, r) => n + r.substats.filter((s) => s.key === 'SPD').length, 0)
    if (spdSubstats > 0) {
      const why = given === undefined
        ? `the scan's source was not given, so its relics are read as ${source}'s`
        : `the ${source} scanner writes SPD rounded down, as the game shows it`
      warnings.push({
        severity: 'warning',
        code: 'spd-may-be-understated',
        message: `SPD may be understated by up to just under ${spdSubstats} (${spdSubstats} SPD substat${spdSubstats === 1 ? '' : 's'}, each can hide just under 1): ${why}`,
        team,
        member,
      })
    }
  }
  return { source, relics }
}

/** Read relics as this scanner's when the caller does not say where they came from: the one whose SPD is not trusted. */
const UNKNOWN_SOURCE_FALLBACK = 'HSR-Scanner'

/** Runs `f`; a thrown error becomes one problem line instead of stopping the whole check. */
function attempt<T>(f: () => T, at: string, problems: string[]): T | undefined {
  try {
    return f()
  } catch (cause) {
    problems.push(`${at}: ${(cause as Error).message}`)
    return undefined
  }
}
