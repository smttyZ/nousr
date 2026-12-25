import type { SetModule } from './equipment'

/**
 * Champion of Streetwise Boxing (set 105), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 105`) and script
 * (`ability-script.mjs --set 105`).
 * Summary: 2 pieces Physical DMG +10% (always on, Fribbels adds it). 4 pieces: after the wearer attacks or is hit, ATK +5% for
 * the rest of the battle, up to 5 stacks.
 *
 * The ATK is Fribbels' menu (stack count, default 5), so the module always gives its live value, from 0.
 *
 * - An action of the wearer that attacks is one stack, after it (`OnAfterAttack`).
 * - A hit by an enemy is one stack with the probability the enemy turn gives (a bounce: `attack.hits` trials), as Longevous
 *   Disciple reads it. The stacks are a distribution over 0 to 5 and the kernel gets the mean, so the cap applies per outcome.
 *
 * The text's cap is 5 (the script's modifier says 6 layers but takes its limit from the set's parameter).
 */
const NAME = 'Champion of Streetwise Boxing'
export const MAX_STREETWISE = 5

export const ChampionOfStreetwiseBoxing: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '105',

  create(battle, wearer, pieces) {
    if (pieces !== 4) return {}
    const me = wearer.key
    const { bus } = battle.timeline
    const dist = [1, 0, 0, 0, 0, 0]
    const trial = (p: number) => {
      for (let n = MAX_STREETWISE - 1; n >= 0; n--) {
        const moved = dist[n]! * p
        dist[n] = dist[n]! - moved
        dist[n + 1] = dist[n + 1]! + moved
      }
    }

    bus.on('actionUsed', (action) => {
      if (action.actor === me && action.enemiesHit.length > 0) trial(1)
    })
    bus.on('allyHit', ({ unit, attack, hits }) => {
      if (unit !== me || !(hits > 0)) return
      const profileAttack = battle.enemies.profile.attacks.find((a) => a.id === attack)
      if (!profileAttack) throw new Error(`${NAME}: no enemy attack "${attack}" in the profile`)
      if (profileAttack.target === 'bounce') {
        for (let i = 0; i < profileAttack.hits; i++) trial(Math.min(1, hits / profileAttack.hits))
      } else trial(Math.min(1, hits))
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: dist.reduce((sum, p, n) => sum + p * n, 0) } }),
    }
  },
}
