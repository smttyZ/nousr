import { describe, expect, it } from 'vitest'
import type { Battle, Member } from '../battle/battle'
import { createRegistry } from './equipment'
import { PostOpConversation } from './postOpConversation'

/**
 * Both parts of the passive are priced by the kernel (Natasha's integration test measures them on the real one); what is left to
 * check here is that the module registers under the right id and tracks nothing on the timeline.
 */
describe('Post-Op Conversation', () => {
  it('registers as light cone 21000 and has no behaviour of its own', () => {
    const registry = createRegistry([PostOpConversation])
    expect(registry.lightCones.get('21000')).toBe(PostOpConversation)
    expect(PostOpConversation.name).toBe('Post-Op Conversation')
    expect(PostOpConversation.create({} as Battle, {} as Member)).toEqual({})
  })
})
