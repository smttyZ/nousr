import type { Battle } from '../battle/battle'
import type { EngineEvents } from '../engine/events'
import { levelsOf } from '../levels/levels'

/**
 * "Is this action a Follow-Up ATK?" for the actions whose engine kind is not `followUp` but that the game's text calls one:
 *
 * - Feixiao (1220), trace Formshift: her Ultimate "is considered as a Follow-Up ATK" (kind `ultimate`).
 * - Topaz (1112): her Skill "is considered as launching a Follow-Up ATK" (kind `skill`), and with the trace Overdraft so is her
 *   Basic ATK (kind `basic`).
 *
 * An action has one kind, so without this list the other kits and equipment that ask `kind === 'followUp'` miss these. Only
 * Feixiao, Topaz, I Venture Forth to Hunt and Worrisome, Blissful read it so far (see the design question in the PR).
 */
export function countsAsFollowUp(battle: Battle, action: Pick<EngineEvents['actionUsed'], 'actor' | 'kind'>): boolean {
  if (action.kind === 'followUp') return true
  if (!battle.isCharacter(action.actor)) return false
  const member = battle.member(action.actor)
  switch (member.kit.characterId) {
    case '1220':
      return action.kind === 'ultimate' && levelsOf(member).major(2)
    case '1112':
      return action.kind === 'skill' || (action.kind === 'basic' && levelsOf(member).major(1))
    default:
      return false
  }
}
