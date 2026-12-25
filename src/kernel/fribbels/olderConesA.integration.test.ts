import { describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { ATrailOfBygoneBlood } from '../../equipment/aTrailOfBygoneBlood'
import { BeforeTheTutorialMissionStarts } from '../../equipment/beforeTheTutorialMissionStarts'
import { BoundlessChoreo } from '../../equipment/boundlessChoreo'
import { CollapsingSky } from '../../equipment/collapsingSky'
import { lightConeWithoutBehaviour, type LightConeModule } from '../../equipment/equipment'
import { Fermata } from '../../equipment/fermata'
import { FlamesAfar } from '../../equipment/flamesAfar'
import { GeniusesGreetings } from '../../equipment/geniusesGreetings'
import { HolidayThermaeEscapade } from '../../equipment/holidayThermaeEscapade'
import { ItsShowtime } from '../../equipment/itsShowtime'
import { Loop } from '../../equipment/loop'
import { MutualDemise } from '../../equipment/mutualDemise'
import { NinjaRecordSoundHunt } from '../../equipment/ninjaRecordSoundHunt'
import { NowhereToRun } from '../../equipment/nowhereToRun'
import { Reminiscence } from '../../equipment/reminiscence'
import { Shadowburn } from '../../equipment/shadowburn'
import { ShatteredHome } from '../../equipment/shatteredHome'
import { SolitaryHealing } from '../../equipment/solitaryHealing'
import { SweatNowCryLess } from '../../equipment/sweatNowCryLess'
import { TheFlowerRemembers } from '../../equipment/theFlowerRemembers'
import { VictoryInABlink } from '../../equipment/victoryInABlink'
import { Void } from '../../equipment/void'
import { WoofWalkTime } from '../../equipment/woofWalkTime'
import { KITS } from '../../kits'
import type { ConditionalValues, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** The older light cones of batch A against the real Fribbels kernel. */

const kernel = new FribbelsKernel()
const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 5, [Stats.CD]: 10 },
}
const WEARERS = { Nihility: '1108', Destruction: '1109', Remembrance: '1407' } as const
type WearerPath = keyof typeof WEARERS

interface Ask { conditionals?: ConditionalValues, injectedBuffs?: InjectedBuff[], s?: number }
const price = (path: WearerPath, id: string, ask: Ask = {}) => {
  const attacker: KernelUnit = {
    characterId: WEARERS[path], eidolon: 0, lightConeId: id, superimposition: ask.s ?? 1,
    ...(ask.conditionals && { lightConeConditionals: ask.conditionals }),
  }
  return kernel.actionDamage({ attacker, teammates: [], build, ...(ask.injectedBuffs && { injectedBuffs: ask.injectedBuffs }) })
}

/** The share an ability gains when the switch goes from `off` to `on`. */
const gain = (path: WearerPath, id: string, on: ConditionalValues, off: ConditionalValues, ability: string, s = 1) =>
  price(path, id, { conditionals: on, s }).damage[ability]! / price(path, id, { conditionals: off, s }).damage[ability]! - 1

describe('DMG switches move damage as the text says', () => {
  it.each([
    ['20011', 'Nihility', 'enemySlowedDmgBuff', 'BASIC', 2],
    ['20009', 'Destruction', 'enemyHp50Buff', 'BASIC', 2],
    ['21022', 'Nihility', 'enemyShockWindShear', 'DOT', 2],
    ['21022', 'Nihility', 'enemyShockWindShear', 'BASIC', 2],
    ['21026', 'Destruction', 'enemyBurnedBleeding', 'BASIC', 2],
    ['24003', 'Nihility', 'postUltDotDmgBuff', 'DOT', 2],
    ['21061', 'Nihility', 'vulnerability', 'BASIC', 1.6],
    ['21052', 'Remembrance', 'dmgBoost', 'BASIC', 1.5],
    ['21050', 'Remembrance', 'teamDmgBuff', 'BASIC', 2],
  ] as const)('%s %s on %s, S5 to S1 as the values', (id, path, key, ability, ratio) => {
    const at = (s: number) => gain(path, id, { [key]: true }, { [key]: false }, ability, s)
    expect(at(1)).toBeGreaterThan(0)
    expect(at(5) / at(1)).toBeCloseTo(ratio, 5)
  })

  it('Solitary Healing boosts DoT only', () => {
    expect(gain('Nihility', '24003', { postUltDotDmgBuff: true }, { postUltDotDmgBuff: false }, 'BASIC')).toBeCloseTo(0, 9)
  })

  it('Collapsing Sky: Basic ATK and Skill, not the Ultimate', () => {
    const g = (ability: string) => gain('Destruction', '20002', {}, { basicSkillDmgBuff: false }, ability)
    expect(g('BASIC')).toBeGreaterThan(0)
    expect(g('SKILL')).toBeGreaterThan(0)
    expect(g('ULT')).toBeCloseTo(0, 9)
  })

  it('A Trail of Bygone Blood: Skill and Ultimate, not the Basic ATK', () => {
    const g = (ability: string) => gain('Destruction', '21058', {}, { skillUltDmgBoost: false }, ability)
    expect(g('SKILL')).toBeGreaterThan(0)
    expect(g('ULT')).toBeGreaterThan(0)
    expect(g('BASIC')).toBeCloseTo(0, 9)
  })

  it('Geniuses\' Greetings: the Basic ATK only', () => {
    const g = (ability: string) => gain('Remembrance', '21051', { basicDmgBoost: true }, { basicDmgBoost: false }, ability)
    expect(g('BASIC')).toBeGreaterThan(0)
    expect(g('SKILL')).toBeCloseTo(0, 9)
  })

  it('It\'s Showtime and Reminiscence stacks are linear, fractions too', () => {
    for (const [path, id, key, max] of [['Nihility', '21041', 'trickStacks', 3], ['Remembrance', '20022', 'dmgStacks', 4]] as const) {
      const at = (n: number) => gain(path, id, { [key]: n }, { [key]: 0 }, 'BASIC')
      expect(at(0.5)).toBeGreaterThan(0)
      expect(at(max) / at(0.5)).toBeCloseTo(max / 0.5, 5)
    }
  })

  it('Victory In a Blink and Holiday Thermae reach a teammate', () => {
    for (const [id, key, mate] of [['21050', 'teamDmgBuff', '1407'], ['21061', 'vulnerability', '1108']] as const) {
      const at = (on: boolean) => kernel.actionDamage({
        attacker: { characterId: '1106', eidolon: 0, lightConeId: '21018', superimposition: 1 },
        teammates: [{ characterId: mate, eidolon: 0, lightConeId: id, superimposition: 1, lightConeConditionals: { [key]: on } }],
        build,
      }).damage.BASIC!
      expect(at(true)).toBeGreaterThan(at(false))
    }
  })

  it('The Flower Remembers boosts the memosprite\'s CRIT DMG only', () => {
    const g = (ability: string) => gain('Remembrance', '21057', {}, { memoCdBoost: false }, ability)
    expect(g('MEMO_SKILL')).toBeGreaterThan(0)
    expect(g('BASIC')).toBeCloseTo(0, 9)
  })
})

describe('stats', () => {
  it.each([[1, 0.2], [5, 0.4]])('Void S%i: +%f Effect Hit Rate', (s, value) => {
    const at = (initialEhrBuff: boolean) => price('Nihility', '20004', { conditionals: { initialEhrBuff }, s }).stats.EHR
    expect(at(true) - at(false)).toBeCloseTo(value)
  })

  it.each([[1, 0.12], [5, 0.24]])('Mutual Demise S%i: +%f CRIT Rate', (s, value) => {
    const at = (selfHp80CrBuff: boolean) => price('Destruction', '20016', { conditionals: { selfHp80CrBuff }, s }).stats.CR
    expect(at(true) - at(false)).toBeCloseTo(value)
  })

  it.each([[1, 0.24], [5, 0.48]])('Boundless Choreo S%i: +%f CRIT DMG', (s, value) => {
    const at = (enemyDefReducedSlowed: boolean) => price('Nihility', '21044', { conditionals: { enemyDefReducedSlowed }, s }).stats.CD
    expect(at(true) - at(false)).toBeCloseTo(value)
  })

  it('Before the Tutorial Mission Starts and Nowhere to Run: Fribbels adds the always-on stat', () => {
    expect(price('Nihility', '22000', { s: 5 }).stats.EHR - price('Nihility', '22000').stats.EHR).toBeCloseTo(0.2)
    expect(price('Destruction', '21033', { s: 5 }).stats.ATK).toBeGreaterThan(price('Destruction', '21033').stats.ATK)
  })

  it('Flames Afar and Ninja Record: the injected buff does what the switch we keep off would', () => {
    const flames = (injectedBuffs?: InjectedBuff[]) => price('Destruction', '21038', { conditionals: { dmgBuff: false }, ...(injectedBuffs && { injectedBuffs }) }).damage.BASIC!
    expect(flames([{ stat: 'DMG_PERCENT', value: 0.25, target: 'self' }])).toBeCloseTo(price('Destruction', '21038', { conditionals: { dmgBuff: true } }).damage.BASIC!, 6)
    expect(price('Destruction', '21038', { conditionals: { dmgBuff: true } }).damage.BASIC!).toBeGreaterThan(flames())
    const ninja = (injectedBuffs?: InjectedBuff[]) => price('Destruction', '22003', { conditionals: { cdBuff: false }, ...(injectedBuffs && { injectedBuffs }) }).stats.CD
    expect(ninja([{ stat: 'CRIT_DMG', value: 0.18, target: 'self' }]) - ninja()).toBeCloseTo(0.18)
  })
})

// ---------------------------------------------------------------- through the battle, real kits

const kitFor = (id: string) => [...KITS.values()].find(({ kit }) => kit.characterId === id)!.kit

function realBattle(path: WearerPath, module: LightConeModule, superimposition = 5, characterId: string = WEARERS[path]) {
  return new Battle({
    members: [{
      key: 'me', kit: kitFor(characterId), eidolon: 0, affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
      kernel: { unit: { characterId, eidolon: 0, lightConeId: module.id, superimposition }, build },
      equipment: { lightCone: module, sets: [] },
    }],
    policy: [
      { unit: 'me', use: 'ultimate', when: [] },
      { unit: 'me', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
      { unit: 'me', use: 'basic', when: [] },
    ],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 4,
    start: { energy: 0.5, skillPoints: 3, techniques: true },
    kernel,
  })
}

describe('through a battle with a real kit', () => {
  it.each([
    ['Nihility', Void], ['Nihility', Loop], ['Nihility', Fermata], ['Nihility', ItsShowtime], ['Nihility', BoundlessChoreo],
    ['Nihility', HolidayThermaeEscapade], ['Nihility', BeforeTheTutorialMissionStarts], ['Nihility', SolitaryHealing],
    ['Destruction', CollapsingSky], ['Destruction', ShatteredHome], ['Destruction', MutualDemise], ['Destruction', WoofWalkTime],
    ['Destruction', NowhereToRun], ['Destruction', FlamesAfar], ['Destruction', ATrailOfBygoneBlood], ['Destruction', NinjaRecordSoundHunt],
    ['Remembrance', Shadowburn], ['Remembrance', Reminiscence], ['Remembrance', VictoryInABlink], ['Remembrance', GeniusesGreetings],
    ['Remembrance', SweatNowCryLess], ['Remembrance', TheFlowerRemembers],
  ] as const)('%s wearer runs with %o', (path, module) => {
    for (const s of [1, 5]) expect(realBattle(path, module, s).run().totalDamage).toBeGreaterThan(0)
  })

  const plain = (module: LightConeModule) => lightConeWithoutBehaviour({ id: module.id, name: 'plain', reason: 'baseline' })

  it('Before the Tutorial Mission Starts: the Energy reaches the wearer', () => {
    const energy = (module: LightConeModule) => {
      const battle = realBattle('Nihility', module)
      battle.applyDebuff({ id: 'pela.exposed', target: battle.primary, source: 'me' })
      battle.member('me').instance.actions.basic!.use()
      return battle.party.get('me').energy
    }
    expect(energy(BeforeTheTutorialMissionStarts) - energy(plain(BeforeTheTutorialMissionStarts))).toBeCloseTo(8)
  })

  it('Shadowburn: the Skill Point and Energy when Hyacine summons Little Ica', () => {
    const totals = (module: LightConeModule) => {
      const battle = realBattle('Remembrance', module, 5, '1409')
      battle.party.setEnergy('me', 0)
      battle.member('me').instance.actions.skill!.use()
      expect(battle.memospritesOf('me')).toHaveLength(1)
      return [battle.skillPoints, battle.party.get('me').energy] as const
    }
    const [points, energy] = totals(Shadowburn)
    const [basePoints, baseEnergy] = totals(plain(Shadowburn))
    expect(points - basePoints).toBeCloseTo(1)
    expect(energy - baseEnergy).toBeCloseTo(20)
  })
})
