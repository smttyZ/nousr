import { certain, IMPRISONED } from '../battle/battle'
import type { SetModule } from './equipment'

/**
 * Wastelander of Banditry Desert (set 112), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 112`), the script
 * (`ability-script.mjs 1009 --set 112`) and Fribbels' `sets/relics/WastelanderOfBanditryDesert.ts`. 2 pieces: Imaginary DMG +10%
 * (the kernel adds it). 4 pieces: against a debuffed enemy CRIT Rate +10%; against an Imprisoned enemy CRIT DMG +20% as well.
 *
 * Fribbels' value is a menu, 0 off, 1 debuffed, 2 Imprisoned, with a default of 1. It is read per enemy from the debuffs it has
 * now. Imprisoned is the engine's one state (`IMPRISONED`: an Imaginary break, Welt). Debuffs are present with a probability
 * (K22), and the menu is priced in each state (`Battle.kernelResult`).
 */
export const WastelanderOfBanditryDesert: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Wastelander of Banditry Desert',
  setId: '112',

  create(battle, _wearer, pieces) {
    if (pieces < 4) return {}
    return {
      attackerState: (enemy) => {
        const value = battle.debuffCount(enemy) < 1 ? 0 : certain(battle.presence(enemy, IMPRISONED)) ? 2 : 1
        return { setConditionals: { 'Wastelander of Banditry Desert': value } }
      },
    }
  },
}