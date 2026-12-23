import type { Battle, Member } from '../battle/battle'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Arlan (1008), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1008`), his ability script
 * (`ability-script.mjs 1008`, Avatar_Arlan_00_Ability.json) and Fribbels'
 * vendor/hsr-optimizer/src/lib/conditionals/character/1000/Arlan.ts. Destruction, Lightning, 110 energy.
 * Values are Lv10 / Lv6 (and the eidolon level in brackets).
 *
 * - Basic ATK: 100% ATK (110% from E3), +20 energy, +1 SP, toughness 30 in hits of 30% / 70% (script).
 * - Skill (no Skill Point, +30): consumes 15% of his Max HP (down to 1 HP at the least), then 240% (264% from E3) on one enemy,
 *   toughness 60. The HP is spent before the hit (script), so the hit has the Talent and E1 at the lower HP.
 * - Ultimate (110, +5): 320% (345.6% from E5) on one enemy and 160% (172.8%) on the adjacent ones, toughness 60 each, in hits
 *   of 30% / 10% / 60% (script).
 * - Talent: DMG dealt up by the maximum, 72% (79.2% from E5), times his missing share of HP (script).
 * - Technique: an attack (toughness 60) and, in battle, 80% ATK on every enemy. The damage is left out, as in every kit.
 * - E1: at 50% HP or less, Skill DMG +10%. E4: once, in the first 2 turns, a killing blow restores him to 25% of Max HP instead.
 *   E6: at 50% HP or less, Ultimate DMG +20% and the adjacent enemies take the main multiple.
 *
 * Where the sources differ: the script gives the Talent as maximum x (1 - HP share), Fribbels as min(maximum, 1 - HP share). The
 * script is followed (the text says only "up to a maximum"): Fribbels gets the HP share and the difference is injected. E1 and
 * E6 are Fribbels', read at the same HP share.
 * Fribbels' Ultimate has one hit: the adjacent enemies are priced with it, at their own multiple.
 *
 * IN-GAME CHECK: at 50% HP, is the Talent's bonus 36% (script) or 50% (Fribbels)?
 * IN-GAME CHECK: E4's 2 turns: does it last through his second turn? Read as yes (it ends at the end of that turn).
 *
 * NOT MODELLED:
 * - B1 (needs an enemy to be defeated) and B2 (resistance to damage over time on him, which changes no damage).
 * - B3: it needs him to enter the battle at 50% HP or less, and every battle starts at full HP.
 * - E2's dispel: allies carry no debuffs.
 * - The Technique's overworld attack and its damage.
 */

const MAX_ENERGY = 110
const ENERGY = { basic: 20, skill: 30, ult: 5 } as const
const TOUGHNESS = { basic: 30, skill: 60, ult: 60, adjacent: 60, technique: 60 } as const
const BASIC_HITS = [0.3, 0.7]
const ULT_HITS = [0.3, 0.1, 0.6]
/** The same at every Skill level (data/levels/1008.json). */
const SKILL_COST = 0.15
const HALF_HP = 0.5
const E4_RESTORE = 0.25
const E4_TURNS = 2
/** The lowest HP share Fribbels' slider takes. */
const MIN_HP_SHARE = 0.01
const EPS = 1e-9

export function arlanScalings(eidolon: number) {
  const skillUp = eidolon >= 3
  const ultUp = eidolon >= 5
  return {
    basic: skillUp ? 1.1 : 1.0,
    skill: skillUp ? 2.64 : 2.4,
    ult: ultUp ? 3.456 : 3.2,
    ultAdjacent: ultUp ? 1.728 : 1.6,
    talent: ultUp ? 0.792 : 0.72,
  }
}

export const arlanModifierIds = (owner: string) => ({
  revive: `arlan.turn_the_tables:${owner}`,
})

export const Arlan: Kit = {
  characterId: '1008',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = arlanScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '100801', 0),
      skillCost: SKILL_COST,
      skill: max.skill * lv.ratio('skill', '100802', 1),
      ult: max.ult * lv.ratio('ult', '100803', 0),
      ultAdjacent: max.ultAdjacent * lv.ratio('ult', '100803', 1),
      talent: max.talent * lv.ratio('talent', '100804', 0),
    }
    const ids = arlanModifierIds(me)

    const downed = () => party.get(me).downed
    const hpShare = () => party.get(me).hp / party.get(me).maxHp

    // ---------------------------------------------------------------- E4

    if (e >= 4) {
      modifiers.apply({ id: ids.revive, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
      party.addKnockdownGuard(ids.revive, ({ unit }) => {
        if (unit !== me || !modifiers.has(me, ids.revive)) return undefined
        modifiers.remove(me, ids.revive)
        return E4_RESTORE * party.get(me).maxHp
      })
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, ENERGY.basic)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS.basic, toughnessHits: BASIC_HITS }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              party.consumeHp(me, s.skillCost * party.get(me).maxHp, me)
              party.gainEnergy(me, ENERGY.skill)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS.skill }] })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !downed() && party.get(me).energy >= MAX_ENERGY - EPS,
          use: () => {
            party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.gainEnergy(me, ENERGY.ult)
              const raised = e >= 6 && hpShare() <= HALF_HP + EPS
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{
                  shape: 'blast', scaling: s.ult, adjacent: raised ? s.ult : s.ultAdjacent, hit: 0,
                  toughness: TOUGHNESS.ult, toughnessHits: ULT_HITS, adjacentToughness: TOUGHNESS.adjacent,
                }],
              })
            })
          },
        },
      },

      quantities: {
        /** His HP as a share of his Max HP. */
        hp_share: hpShare,
        /** Whether E4 can still save him. */
        revive_ready: () => modifiers.has(me, ids.revive),
      },

      attackerState: () => {
        const share = party.has(me) ? hpShare() : 1
        const given = Math.min(1, Math.max(MIN_HP_SHARE, share))
        // What the script gives minus what Fribbels applies from the slider.
        const difference = s.talent * (1 - share) - Math.min(max.talent, 1 - given)
        return {
          characterConditionals: { selfCurrentHpPercent: given },
          injectedBuffs: Math.abs(difference) < EPS ? [] : [{ stat: 'DMG_PERCENT', value: difference, target: 'self', label: 'Arlan Pain and Anger' }],
        }
      },
      teammateState: () => ({ characterConditionals: {} }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        battle.performAction(me, 'technique', 'trigger', () => {
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 0, hit: 0, toughness: TOUGHNESS.technique }] })
        })
      },
    }
  },
}
