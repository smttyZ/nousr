/**
 * A policy (a scenario's rules) that names something this team does not have, leaves out a target an action needs, or compares a
 * quantity the wrong way. The scenario is wrong, not NouSR. In a file of its own, so the kits can use it without importing the battle.
 */
export class PolicyError extends Error {
  override name = 'PolicyError'
}
