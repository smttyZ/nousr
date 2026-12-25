import type { Battle } from '../battle/battle'
import type { InjectedBuff } from '../kernel/types'
import type { SetModule } from './equipment'

/**
 * Subspace ASC Center (set 330), an ornament, from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 330`) and ability
 * script (`ability-script.mjs --set 330`: checked once, `OnEnterBattle`, on the wearer's SPD then; the buff stays).
 * Summary: the wearer's SPD +6% (always on, Fribbels). With SPD 145 or higher, all allies' Break Effect +18% after entering
 * combat; it does not stack.
 *
 * Fribbels is at 15% (`sets/ornaments/SubspaceASCCenter.ts`) and checks live SPD: it gives its 15% to the wearer's own attacks
 * whenever the wearer's SPD is 145 or more, and its team flag has no SPD check. So the module injects the text's 18% itself, never
 * sets the team flag, and cancels Fribbels' 15% on the wearer's own attacks while the wearer's SPD is 145 or more.
 *
 * Both injected buffs on the wearer's own request aim at 'team' so that a memosprite of the wearer's gets them too, as it gets
 * Fribbels' 15% ('self' would leave it out). Buffs in `attackerState` never reach another member.
 *
 * The entry check reads the timeline's SPD the first time the set is asked (or at `battleStart`), so every kit's own setup is in.
 * The two SPD views (timeline and kernel) must agree on which side of 145 the wearer is, or the run stops (as Fleet of the Ageless).
 *
 * IN-GAME CHECK: whether SPD buffs applied at the start of battle count for the 145 check (built: those on the timeline when first
 * asked).
 */

const NAME = 'Subspace ASC Center'
const THRESHOLD = 145
const BREAK_EFFECT = 0.18
const FRIBBELS_BREAK_EFFECT = 0.15
const EPSILON = 1e-9

const reached = (spd: number): boolean => spd + EPSILON >= THRESHOLD

/** Who gives the battle its one copy of the team buff. */
const givers = new WeakMap<Battle, string>()

export const SubspaceAscCenter: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '330',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    let entered = false
    const enter = () => {
      if (entered || !timeline.has(me)) return
      entered = true
      if (reached(timeline.spd(me)) && !givers.has(battle)) givers.set(battle, me)
    }
    timeline.bus.on('battleStart', enter)

    const buff = (value: number, target: InjectedBuff['target'], label: string): InjectedBuff => ({ stat: 'BREAK_EFFECT', value, target, label })
    const giving = () => {
      enter()
      return givers.get(battle) === me
    }

    const check = () => {
      if (!timeline.has(me)) return
      const live = timeline.spd(me)
      const priced = battle.combatStats(me).SPD
      if (reached(live) === reached(priced)) return
      throw new Error(
        `${NAME} on ${me}: the timeline has ${me} at SPD ${live.toFixed(2)} and the kernel at ${priced.toFixed(2)}, on different sides of ` +
          `the ${THRESHOLD} SPD threshold, so Fribbels' own Break Effect and the module's cancel of it would disagree.`,
      )
    }
    timeline.bus.on('turnStart', check)
    timeline.bus.on('actionUsed', check)

    return {
      attackerState: () => {
        const injected: InjectedBuff[] = []
        if (giving()) injected.push(buff(BREAK_EFFECT, 'team', `${NAME} 18%`))
        if (timeline.has(me) && reached(timeline.spd(me))) injected.push(buff(-FRIBBELS_BREAK_EFFECT, 'team', `${NAME}: cancel Fribbels' 15%`))
        return injected.length > 0 ? { injectedBuffs: injected } : {}
      },
      teammateState: () => (giving() ? { injectedBuffs: [buff(BREAK_EFFECT, 'team', NAME)] } : {}),
    }
  },
}
