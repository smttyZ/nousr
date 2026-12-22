import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'

/**
 * "When the wearer is targeted by another ally's ability": the trigger Phainon's Talent and Wavestrider Captain share.
 *
 * No event names the targets of an ability, so this reads them from what an ally's action did to the wearer while that
 * action was the innermost one in progress: a modifier put on the wearer with that ally (or its summon or memosprite) as
 * source, a heal or a Shield from it, energy the wearer gained, or an action advance of the wearer. Each action counts once.
 * Actions of kind `trigger` are not ability uses and do not count.
 *
 * What it cannot see: an ability on the wearer that leaves none of these traces (an effect kept in a kit's private variable).
 * Energy is only visible while the wearer has a positive max energy and room or overflow for it.
 *
 * `energy` is called separately, once per action, when the action gave the wearer energy (Phainon's B2).
 */
export function onTargetedByAlly(
  battle: Battle,
  wearer: Member,
  callbacks: { targeted?: (actor: UnitId) => void, energy?: (actor: UnitId) => void },
): void {
  const me = wearer.key
  const { timeline } = battle
  /** Actions in progress or done by another ally, by serial. */
  const actions = new Map<number, UnitId>()
  const targetedSerials = new Set<number>()
  const energySerials = new Set<number>()

  const ownerOf = (unit: UnitId): UnitId =>
    battle.ownerOf(unit) ?? battle.members.find((m) => battle.summonsOf(m.key).includes(unit))?.key ?? unit
  const otherAlly = (unit: UnitId): boolean => ownerOf(unit) !== me && (battle.isAlly(unit) || battle.isSummon(unit))

  timeline.bus.on('actionStarted', ({ actor, kind }) => {
    const serial = battle.actionSerialInProgress
    if (serial !== undefined && kind !== 'trigger' && otherAlly(actor)) actions.set(serial, actor)
  })
  timeline.bus.on('actionUsed', ({ serial }) => {
    actions.delete(serial)
    targetedSerials.delete(serial)
    energySerials.delete(serial)
  })

  /** The other ally whose action is in progress, or undefined. */
  const current = (): { serial: number, actor: UnitId } | undefined => {
    const serial = battle.actionSerialInProgress
    const actor = serial === undefined ? undefined : actions.get(serial)
    return actor === undefined ? undefined : { serial: serial!, actor }
  }
  const targeted = () => {
    const now = current()
    if (!now || targetedSerials.has(now.serial)) return
    targetedSerials.add(now.serial)
    callbacks.targeted?.(now.actor)
  }

  timeline.bus.on('modifierApplied', ({ modifier }) => {
    if (modifier.target === me && modifier.source !== undefined && otherAlly(modifier.source)) targeted()
  })
  timeline.bus.on('healed', ({ unit, source }) => {
    if (unit === me && otherAlly(source)) targeted()
  })
  timeline.bus.on('shieldGranted', ({ unit, source }) => {
    if (unit === me && otherAlly(source)) targeted()
  })
  timeline.bus.on('gaugeChanged', ({ unit, cause }) => {
    if (unit === me && cause === 'advance') targeted()
  })
  timeline.bus.on('energyGained', ({ unit }) => {
    if (unit !== me) return
    const now = current()
    if (!now) return
    targeted()
    if (energySerials.has(now.serial)) return
    energySerials.add(now.serial)
    callbacks.energy?.(now.actor)
  })
}
