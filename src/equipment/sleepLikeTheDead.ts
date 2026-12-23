import type { LightConeModule } from './equipment'

/**
 * Sleep Like the Dead (23012), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23012`) and its ability script
 * (`ability-script.mjs --lc 23012`). The Hunt. CRIT DMG +30% (to 50% at superimposition 5) is always on and Fribbels adds it.
 * When the wearer's Basic ATK or Skill DMG does not CRIT: CRIT Rate +36% (42, 48, 54, 60%) for 1 turn, at most once every
 * 3 turns. That CRIT Rate is Fribbels' `missedCritCrBuff`, which is what this module switches.
 *
 * Script: the event is each hit (OnAfterHit) of attack type Normal or BPSkill, so follow-ups, the Ultimate and Additional DMG
 * do not count. The buff and the cooldown are two modifiers that count the wearer's turns.
 *
 * Expected value (DESIGN.md): an attack of h hits has at least one non-CRIT with 1 - CR^h, CR being the CRIT Rate without this
 * buff (the part that can trigger never has it). Each trigger is kept as its own share with its own two countdowns; the buff is
 * a modifier with the chance of the shares that still have it, the cooldown is the sum of the shares that are still cooling.
 * The cooldown is not a modifier, so that it adds no debuff state to price.
 *
 * Both countdowns drop at the end of the wearer's turns, the turn of the trigger not counted: after a trigger on turn N the buff
 * lasts to the end of turn N+1 and the next trigger can come on turn N+4.
 *
 * IN-GAME CHECK: after a trigger on turn N, is the next one possible on turn N+3 or N+4?
 *
 * NOT MODELLED: a non-CRIT of an earlier hit raising the CRIT Rate of the later hits of the same attack.
 */

const CRIT_RATE = [0.36, 0.42, 0.48, 0.54, 0.6]
const BUFF_TURNS = 1
const COOLDOWN_TURNS = 3
const EPS = 1e-9

export const sleepBuffId = (owner: string) => `lightcone.23012.crit:${owner}`

export const SleepLikeTheDead: LightConeModule = {
  kind: 'lightCone',
  id: '23012',
  name: 'Sleep Like the Dead',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!Number.isInteger(level) || level < 1 || level > 5) {
      throw new Error(`Sleep Like the Dead: superimposition must be 1 to 5, got ${level}`)
    }
    // A passive does nothing for a wearer of another Path.
    if (wearer.kit.path !== 'Hunt') return {}

    const value = CRIT_RATE[level - 1]!
    const id = sleepBuffId(me)
    const { timeline } = battle
    const { modifiers } = timeline
    interface Share { chance: number, buff: number, cooldown: number, turn: number | undefined }
    let shares: Share[] = []

    const sum = (pick: (s: Share) => number) => shares.reduce((n, s) => n + (pick(s) > 0 ? s.chance : 0), 0)

    const syncBuff = () => {
      const chance = Math.min(1, sum((s) => s.buff))
      modifiers.remove(me, id)
      if (chance > EPS) modifiers.apply({ id, target: me, source: me, chance })
    }

    timeline.bus.on('attackResolved', ({ attacker, ability, parts }) => {
      if (attacker !== me || (ability !== 'BASIC' && ability !== 'SKILL')) return
      const available = 1 - sum((s) => s.cooldown)
      if (!(available > EPS)) return
      // Expected number of hits that deal damage. A part of no damage (a Technique's Toughness) is not a Basic ATK hit.
      let hits = 0
      for (const part of parts) {
        if (part.additional || !(part.scaling > 0)) continue
        if (part.shape === 'bounce') { hits += part.hits; continue }
        const each = part.toughnessHits?.length ?? 1
        const reached = part.shape === 'aoe'
          ? battle.enemies.ids.length
          : part.shape === 'blast' ? 1 + battle.adjacentEnemies(part.target ?? battle.primary).length : 1
        hits += each * reached * (part.random ? Math.min(1, part.random.hits * part.random.chance) : 1)
      }
      if (!(hits > 0)) return
      const buffed = Math.min(1, sum((s) => s.buff))
      const critRate = Math.min(1, Math.max(0, battle.combatStats(me).CR - value * buffed))
      const chance = available * (1 - critRate ** hits)
      if (!(chance > EPS)) return
      shares.push({ chance, buff: BUFF_TURNS, cooldown: COOLDOWN_TURNS, turn: timeline.activeTurn?.serial })
      syncBuff()
    })

    timeline.bus.on('turnEnd', ({ unit, serial }) => {
      if (unit !== me || shares.length === 0) return
      for (const share of shares) {
        if (share.turn === serial) continue
        share.buff -= 1
        share.cooldown -= 1
      }
      shares = shares.filter((s) => s.cooldown > 0 || s.buff > 0)
      syncBuff()
    })

    return {
      // Inside a priced state the buff is either there or not.
      attackerState: () => ({ lightConeConditionals: { missedCritCrBuff: battle.presence(me, id) >= 1 - EPS } }),
    }
  },
}
