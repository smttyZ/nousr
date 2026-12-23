import type { LightConeModule } from './equipment'

/**
 * Hidden Shadow (20018), from `node tools/gamedata/lc-text.mjs 20018`; script `--lc 20018`; Fribbels `3star/HiddenShadow.ts`.
 * Text: "After using Skill, the wearer's next Basic ATK deals Additional DMG equal to 60% (75 / 90 / 105 / 120%) of ATK to the
 * target enemy."
 *
 * NOT MODELLED, so the module refuses a Nihility wearer. Its whole effect is that Additional DMG. Fribbels' `basicAtkBuff` adds the
 * hit at the end of the Basic ATK's hit list, which a module cannot address, and an equipment module has no `extraHits`. Leaving
 * the cone in with nothing would silently understate the wearer. A wearer of another Path gets nothing, as in game.
 */
export const HiddenShadow: LightConeModule = {
  kind: 'lightCone',
  id: '20018',
  name: 'Hidden Shadow',

  create(_battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    throw new Error('Hidden Shadow (20018) is not modelled yet: its only effect is Additional DMG, which an equipment module cannot deal')
  },
}
