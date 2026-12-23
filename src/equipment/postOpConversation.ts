import { lightConeWithoutBehaviour } from './equipment'

/**
 * Post-Op Conversation (21000), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21000`) and its script
 * (`ability-script.mjs --lc 21000`). Energy Regeneration Rate +8% (S1; to 16%) and Outgoing Healing +12% (S1; to 24%) on the
 * wearer's Ultimate (`ByCurrentSkillType Ultra`). Fribbels adds both: its switch `postUltHealingBoost` (default on) reaches heal
 * hits tagged as Ultimate only, so there is nothing for the timeline to track.
 *
 * IN-GAME CHECK: whether a heal another effect of the wearer makes during its Ultimate (Huohuo's Talent) gets the bonus. No.
 */
export const PostOpConversation = lightConeWithoutBehaviour({
  id: '21000',
  name: 'Post-Op Conversation',
  reason: 'Energy Regeneration Rate is always on, and Fribbels applies the Outgoing Healing to Ultimate heals only',
})
