import type { LightConeModule } from './equipment'

/**
 * Brighter Than the Sun (23015), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23015`) and its script
 * (`ability-script.mjs --lc 23015`). CRIT Rate +18% to 30% is always on (Fribbels adds it).
 *
 * - "When the wearer uses their Basic ATK": 1 stack of Dragon's Call, up to 2, for 2 turns: ATK and Energy Regeneration Rate
 *   (Fribbels' `dragonsCallStacks`). The script adds it on `OnBeforeSkillUse`, so that same Basic ATK has it. An enhanced Basic ATK
 *   is a Basic ATK; a Follow-Up ATK that only counts as Basic ATK DMG is not.
 * - The Energy Regeneration Rate is also put on the wearer's party record, which is what scales Energy gained.
 * - The duration refreshes with each stack and counts down at the wearer's turn end (the script names no other moment).
 */

export const KEY = 'lightcone.23015'
const MAX_STACKS = 2
const TURNS = 2
/** Energy Regeneration Rate per stack by superimposition: Energy is counted by the party, not the kernel, so the module adds it there. */
const ERR_PER_STACK = [0.06, 0.07, 0.08, 0.09, 0.1]

export const BrighterThanTheSun: LightConeModule = {
  kind: 'lightCone',
  id: '23015',
  name: 'Brighter Than the Sun',

  create(battle, wearer) {
    const me = wearer.key
    const { modifiers, bus } = battle.timeline
    const id = `${KEY}:${me}`
    const stacks = () => modifiers.get(me, id)?.stacks ?? 0
    const errPerStack = ERR_PER_STACK[wearer.kernel.unit.superimposition - 1]!
    let counted = 0
    const syncErr = () => {
      const n = stacks()
      if (n === counted) return
      battle.party.setStats(me, { energyRegen: battle.party.get(me).energyRegen + (n - counted) * errPerStack })
      counted = n
    }
    bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === id) syncErr()
    })

    bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'basic') return
      modifiers.apply({ id, target: me, source: me, stacks: Math.min(MAX_STACKS, stacks() + 1), duration: { turns: TURNS, tick: 'turnEnd' } })
      syncErr()
    })

    return {
      attackerState: () => ({ lightConeConditionals: { dragonsCallStacks: stacks() } }),
    }
  },
}
