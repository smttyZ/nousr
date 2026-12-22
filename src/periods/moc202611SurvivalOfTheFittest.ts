import type { Battle } from '../battle/battle'
import type { PeriodModule } from './period'

/**
 * Memory of Chaos, Survival of the Fittest (runs 2026-11-02 to 2026-12-14; DESIGN.md, decision 4b).
 *
 * In-game rule text (Smitty, 2026-11-16):
 *
 *   "When an ally target uses their Ultimate, they gain 5 Punchlines. At the start of each Cycle, Aha
 *    immediately gains 1 extra turn with a fixed 20 Punchlines taken into account. This turn does not
 *    consume Punchlines."
 *
 * The rules of both are in `src/battle/elation.ts`. A team with no Elation character has no Punchline to gain and no Aha, so the
 * module does nothing for it and the result is the same as with `period: null`.
 */
export const MOC_2026_11_SURVIVAL_OF_THE_FITTEST = 'moc-2026-11-survival-of-the-fittest'

/** Punchline the team gains when an ally uses its Ultimate. */
const ULTIMATE_PUNCHLINE = 5
/** The fixed Punchline of the extra turn Aha gets at the start of each cycle. */
const CYCLE_PUNCHLINE = 20

export const SurvivalOfTheFittest: PeriodModule = {
  id: MOC_2026_11_SURVIVAL_OF_THE_FITTEST,
  name: 'Survival of the Fittest',
  create(battle: Battle): void {
    const { bus } = battle.timeline
    bus.on('actionUsed', (action) => {
      if (battle.elation.active && action.kind === 'ultimate') battle.elation.gainPunchline(ULTIMATE_PUNCHLINE, action.owner ?? action.actor)
    })
    bus.on('cycleStart', () => {
      if (battle.elation.active) battle.elation.grantFixedInstant({ punchline: CYCLE_PUNCHLINE })
    })
  },
}
