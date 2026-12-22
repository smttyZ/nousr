import type { SetModule } from './equipment'

/**
 * Arcadia of Woven Dreams (set 321), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 321`). 2 pieces: "When the
 * number of ally targets on the field is not equal to 4, for every 1 additional/missing ally target, increases the DMG dealt by the
 * wearer and their memosprite by 9%/12%, stacking up to 4/3 time(s)."
 *
 * Fribbels' conditional is the number of ally targets (1 to 8, default 4), applied to the wearer and its memosprite. The module gives
 * the live count: characters not downed plus memosprites on the field. Demiurge is left out: its text says it is Out-of-Bounds.
 * Summons with no HP (Lightning-Lord) are not ally targets.
 *
 * IN-GAME CHECK: whether an untargetable memosprite (Netherwing, in "Backup") counts as an ally target on the field (read as yes).
 */

const NAME = 'Arcadia of Woven Dreams'
const MAX_COUNT = 8

export const ArcadiaOfWovenDreams: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '321',

  create(battle) {
    const count = (): number => {
      let n = 0
      for (const member of battle.members) {
        if (battle.party.get(member.key).downed) continue
        n += 1 + battle.memospritesOf(member.key).filter((id) => !id.endsWith('.demiurge')).length
      }
      return Math.min(MAX_COUNT, Math.max(1, n))
    }
    return { attackerState: () => ({ setConditionals: { [NAME]: count() } }) }
  },
}
