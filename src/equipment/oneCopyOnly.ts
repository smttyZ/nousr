import type { Battle, Member } from '../battle/battle'

/**
 * "Abilities of the same type cannot stack" for a team buff that each copy of a light cone would give. Fribbels applies the
 * buff once per wearer in the request, so exactly one wearer's switch may be on: the highest superimposition, and of equals the
 * leftmost. `skipDowned` is for a buff the script takes away when its wearer is destroyed (`OnDestroy` ... `RemoveModifier`);
 * without it the buff stays after a downed wearer.
 *
 * IN-GAME CHECK: which of two copies of different superimposition counts. The higher one is read.
 */
export function holdsTheOneCopy(battle: Battle, wearer: Member, coneId: string, options: { skipDowned?: boolean } = {}): boolean {
  let best: Member | undefined
  for (const member of battle.members) {
    if (member.equipment?.lightCone.id !== coneId) continue
    if (options.skipDowned && battle.party.get(member.key).downed) continue
    if (!best || member.kernel.unit.superimposition > best.kernel.unit.superimposition) best = member
  }
  return best?.key === wearer.key
}

/** The wearer's superimposition, 1 to 5, or an error naming the cone. */
export function superimpositionOf(wearer: Member, name: string): 1 | 2 | 3 | 4 | 5 {
  const level = wearer.kernel.unit.superimposition
  if (level !== 1 && level !== 2 && level !== 3 && level !== 4 && level !== 5) {
    throw new Error(`${name}: superimposition must be 1 to 5, got ${level}`)
  }
  return level
}
