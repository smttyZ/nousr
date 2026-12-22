import type { SetModule } from './equipment'

/**
 * Duran, Dynasty of Running Wolves (set 315), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 315`).
 * 2 pieces: when an ally character uses a Follow-Up ATK, the wearer gains 1 "Merit", up to 5. Each gives Follow-Up DMG +5%;
 * at 5, CRIT DMG +25%. Fribbels' set conditional is the Merit count (0 to 5) and prices both.
 *
 * - Every `followUp` action of an ally counts, the wearer's included, one per action. The text says "ally character", but the game's
 *   script (`MRelic_315_Main`) listens on everything on the allies' side, memosprites included, so theirs count too.
 * - The Follow-Up that grants a stack already has it (`MRelic_315_Listen`: OnBeforeAttack).
 * - No duration: the text gives none.
 */

const MERIT = 'set.315.merit'
const MAX_MERIT = 5

export const DuranDynastyOfRunningWolves: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'Duran, Dynasty of Running Wolves',
  setId: '315',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const stacks = () => timeline.modifiers.get(me, MERIT)?.stacks ?? 0

    timeline.bus.on('actionStarted', (action) => {
      if (action.kind !== 'followUp' || !battle.isAlly(action.actor)) return
      timeline.modifiers.apply({ id: MERIT, target: me, source: me, stacks: Math.min(MAX_MERIT, stacks() + 1) })
    })

    return {
      attackerState: () => ({ setConditionals: { 'Duran, Dynasty of Running Wolves': stacks() } }),
    }
  },
}
