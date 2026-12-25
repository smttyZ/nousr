import type { SetModule } from './equipment'

/**
 * Diviner of Distant Reach (set 130), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 130`) and its
 * script (`ability-script.mjs --set 130`). For any wearer.
 * Summary: 2 pieces SPD +6% (Fribbels adds it). 4 pieces: CRIT Rate +10% / +18% at 120 / 160 SPD before entering battle
 * (Fribbels, from the out-of-combat SPD), and from the wearer's first Elation Skill on, all allies' Elation +10%. Does not stack.
 *
 * The first Elation Skill already has the Elation (`OnBeforeSkillUse`), so it is switched on at `actionStarted`. For the
 * wearer it is Fribbels' set switch; for teammates its `teamRelicSet`, which Fribbels applies once however many wear it.
 *
 * IN-GAME CHECK: whether the team keeps the Elation after the wearer is downed. Read as yes (nothing removes it).
 */

export const DIVINER = 'Diviner of Distant Reach'

export const DivinerOfDistantReach: SetModule = {
  kind: 'set',
  type: 'relic',
  name: DIVINER,
  setId: '130',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    let active = false
    battle.timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === wearer.key && kind === 'elationSkill') active = true
    })
    return {
      attackerState: () => ({ setConditionals: { [DIVINER]: active } }),
      teammateState: () => (active ? { teamRelicSet: DIVINER } : {}),
    }
  },
}
