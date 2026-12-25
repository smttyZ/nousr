import { describe, expect, it } from 'vitest'
import { E1_DEF } from '../kits/anaxa'
import { BAIT, BAIT_DEF_DOWN } from '../kits/ashveil'
import { isDefDownState } from './defDownStates'

const debuff = (id: string, isDebuff = true) => isDefDownState({ id, debuff: isDebuff } as never)

describe('DEF reduction states', () => {
  it('knows the kits\' own ids, with or without who applied them', () => {
    for (const id of [E1_DEF, BAIT_DEF_DOWN, 'pela.exposed']) expect([debuff(id), debuff(`${id}:someone`)]).toEqual([true, true])
  })

  it('leaves out other debuffs, longer names and buffs', () => {
    expect([debuff(BAIT), debuff(`${BAIT_DEF_DOWN}_more`), debuff(BAIT_DEF_DOWN, false)]).toEqual([false, false, false])
  })
})
