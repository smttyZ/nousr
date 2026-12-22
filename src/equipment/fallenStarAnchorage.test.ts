import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { FallenStarAnchorage, TRAILBLAZE_COMPANIONS } from './fallenStarAnchorage'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const NAME = 'Fallen Star Anchorage'

/** A scripted character with a real character id (its member key). */
const as = (key: string, characterId: string): Kit => ({ ...scriptedKit(key), characterId })

function on(wearer: string, ...others: string[]) {
  const members = [
    memberOf('me', as('me', wearer), { module: FallenStarAnchorage, pieces: 2 }),
    ...others.map((id, i) => memberOf(`m${i}`, as(`m${i}`, id))),
  ]
  const battle = battleOf(members, members.map((m) => idle(m.key)), recordingKernel().kernel)
  return instanceOf(battle, 'me').attackerState!('enemy1' as never)!.setConditionals![NAME]
}

describe('Fallen Star Anchorage (327)', () => {
  it('needs the wearer and another teammate to both be Trailblaze Companions', () => {
    expect(on('1510', '1004')).toBe(true)
    expect(on('1510', '1102', '1414')).toBe(true)
    expect(on('1510')).toBe(false)
    expect(on('1510', '1102', '1308')).toBe(false)
    expect(on('1102', '1510', '1004')).toBe(false)
  })

  it('lists Himeko • Nova and every Trailblazer form', () => {
    expect(TRAILBLAZE_COMPANIONS.has('1510')).toBe(true)
    for (let id = 8001; id <= 8010; id++) expect(TRAILBLAZE_COMPANIONS.has(String(id))).toBe(true)
  })
})
