import { oneLine } from '../cli/plain'

/** Enough to fix a file by. A file from somebody else can cause one problem per entry, by the hundred thousand. */
const MAX_LISTED = 50

/** Problems as a list, one line each: they quote the file, and a line break in it must not look like a line of NouSR's own. */
export function listProblems(problems: readonly string[]): string {
  const lines = problems.slice(0, MAX_LISTED).map((p) => `  - ${oneLine(p)}`)
  if (problems.length > MAX_LISTED) lines.push(`  - and ${problems.length - MAX_LISTED} more`)
  return lines.join('\n')
}

/** Everything wrong with a scenario, reported together so one run finds every problem. */
export class ScenarioError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid scenario:\n${listProblems(problems)}`)
    this.name = 'ScenarioError'
  }
}
