import type { Battle } from '../battle/battle'

/**
 * What The Dahlia's effects and her light cone need to know and the engine does not say.
 *
 * Weakness implants: the engine has no "a Weakness was added" event, so the debuffs through which a kit implants one are listed
 * here by modifier id (an id is the entry, or the entry followed by `:<applier>`). Add a kit's id when it implants a Weakness.
 */
const IMPLANTS = ['theDahlia.wilt', 'anaxa.weakness_implant', 'silver_wolf.skill_res', 'firefly.fire_weakness', 'archer.e2_quantum', 'boothill.physical_weakness']

export const isWeaknessImplant = (modifierId: string): boolean =>
  IMPLANTS.some((id) => modifierId === id || modifierId.startsWith(`${id}:`))

/**
 * The standing teammate of `me` with the highest Break Effect as the kernel reports it now (a tie goes to the first in the team), or
 * undefined with no other standing teammate. It asks the kernel: call it from actions and listeners, never from a state method.
 */
export function highestBreakEffectTeammate(battle: Battle, me: string): string | undefined {
  let best: { key: string, be: number } | undefined
  for (const { key } of battle.members) {
    if (key === me || battle.party.get(key).downed) continue
    const be = battle.combatStats(key).BE
    if (best === undefined || be > best.be + 1e-9) best = { key, be }
  }
  return best?.key
}
