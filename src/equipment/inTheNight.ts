import type { LightConeModule } from './equipment'

/**
 * In the Night (light cone 23001), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23001`) and the script
 * (`ability-script.mjs --lc 23001`). CRIT Rate +18% (always on). For every 10 SPD above 100, at most 6 times: Basic ATK
 * and Skill DMG +6% and Ultimate CRIT DMG +12% (superimposition 1). The Hunt wearers only (the light cone's path).
 *
 * The module supplies nothing for a Hunt wearer: Fribbels reads the wearer's SPD and applies both bonuses itself (its
 * `spdScalingBuffs` is on by default, vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/InTheNight.ts). Its SPD
 * includes what the wearer's kit and teammates tell the kernel (Seele's Skill stacks). For a wearer of another Path the
 * switch is off; Fribbels already leaves the CRIT Rate out there.
 *
 * NOT MODELLED: a SPD buff that exists only on the timeline and not in the kernel's stats does not add stacks.
 */
export const InTheNight: LightConeModule = {
  kind: 'lightCone',
  id: '23001',
  name: 'In the Night',
  create: (_battle, wearer) =>
    wearer.kit.path === 'Hunt' ? {} : { attackerState: () => ({ lightConeConditionals: { spdScalingBuffs: false } }) },
}
