import type { LightConeModule } from './equipment'

/**
 * We Will Meet Again (21029), from `node tools/gamedata/lc-text.mjs 21029`; script `--lc 21029`; Fribbels `4star/WeWillMeetAgain.ts`.
 * Text: "After the wearer uses Basic ATK or Skill, deals Additional DMG equal to 48% (60 / 72 / 84 / 96%) of the wearer's ATK to a
 * random enemy that has been attacked."
 *
 * NOT MODELLED, so the module refuses a Nihility wearer, for the reason given in `hiddenShadow.ts`: the whole effect is Additional
 * DMG, and an equipment module cannot give the kernel an extra hit. A wearer of another Path gets nothing, as in game.
 */
export const WeWillMeetAgain: LightConeModule = {
  kind: 'lightCone',
  id: '21029',
  name: 'We Will Meet Again',

  create(_battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    throw new Error('We Will Meet Again (21029) is not modelled yet: its only effect is Additional DMG, which an equipment module cannot deal')
  },
}
