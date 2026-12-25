import type { SetModule } from './equipment'

/**
 * Fallen Star Anchorage (set 327), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs --set 327`).
 * 2 pieces: CRIT Rate +8% (Fribbels adds it). When entering combat, if the wearer and another teammate are both Trailblaze
 * Companions, the wearer's CRIT DMG +32%. Fribbels has the second part as a switch (default on), so the module decides it
 * from the team.
 *
 * The companions are Fribbels' own list (`TRAILBLAZE_COMPANION_IDS`, src/lib/constants/characterTagConstants.ts) as game ids.
 */

const NAME = 'Fallen Star Anchorage'

export const TRAILBLAZE_COMPANIONS: ReadonlySet<string> = new Set([
  '1001', '1002', '1003', '1004', '1213', '1224', '1313', '1413', '1414', '1510',
  '8001', '8002', '8003', '8004', '8005', '8006', '8007', '8008', '8009', '8010',
])

export const FallenStarAnchorage: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '327',

  create(battle, wearer) {
    const me = wearer.key
    return {
      attackerState: () => {
        const companion = (id: string) => TRAILBLAZE_COMPANIONS.has(id)
        const on = companion(battle.member(me).kit.characterId) && battle.members.some((m) => m.key !== me && companion(m.kit.characterId))
        return { setConditionals: { [NAME]: on } }
      },
    }
  },
}
