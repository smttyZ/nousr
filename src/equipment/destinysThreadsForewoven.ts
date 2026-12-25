import { lightConeWithoutBehaviour } from './equipment'

/**
 * Destiny's Threads Forewoven (21039), from the 4.7.0 in-game text (`lc-text.mjs 21039`) and script
 * (`ability-script.mjs --lc 21039`). Text: Effect RES +12% (14/16/18/20%). "For every 100 of DEF the wearer has, increases the
 * wearer's DMG dealt by 0.8% (0.9/1/1.1/1.2%), up to a maximum DMG increase of 32% (36/40/44/48%)."
 * The script reads the wearer's DEF whenever it changes. Fribbels does the same from the DEF the request prices with (no
 * switch), so the live value is already right.
 */
export const DestinysThreadsForewoven = lightConeWithoutBehaviour({
  id: '21039',
  name: "Destiny's Threads Forewoven",
  reason: 'Effect RES is always on, and Fribbels computes the DEF-based DMG boost from the DEF being priced',
})
