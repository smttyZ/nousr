import type { Battle, Member } from '../battle/battle'

/**
 * "When the wearer uses their Skill, the next ally taking action (except the wearer) deals more DMG for 1 turn": the trigger
 * Past and Future (21025) and But the Battle Isn't Over (23003) share. Returns whether `who` holds the buff now.
 *
 * The wearer's Skill marks the effect pending, and it lands on the first turn of an ally character other than the wearer that starts
 * after that. It is not tied to the Skill's target.
 */
export function onNextAllyAfterSkill(battle: Battle, wearer: Member, lightConeId: string): (who: string) => boolean {
  const me = wearer.key
  const { timeline } = battle
  const id = `lightcone.${lightConeId}.dmg:${me}`
  let pending = false

  timeline.bus.on('actionUsed', (action) => {
    if (action.actor === me && action.kind === 'skill') pending = true
  })

  timeline.bus.on('turnStart', (turn) => {
    if (!pending || turn.unit === me || !battle.isCharacter(turn.unit) || battle.party.get(turn.unit).downed) return
    pending = false
    timeline.modifiers.apply({
      id,
      target: turn.unit,
      source: me,
      duration: { turns: 1, tick: 'turnEnd', countApplicationTurn: true },
    })
  })

  return (who) => who !== me && timeline.modifiers.has(who, id)
}
