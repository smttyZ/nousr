/**
 * Reading the files a run is given. A scenario may come from somebody else (SECURITY.md, "Files from other people"), so the
 * `account` path inside it is not trusted: it may only lead to an ordinary file on the same drive or share as the scenario.
 */
import { readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { ScenarioError } from './error'

/** Far more than any scenario or scan needs (a real one is under 20), and little enough for every check that walks the file. */
const MAX_DEPTH = 100

/**
 * The file a scenario's `account` path means. Full paths, drive letters and network names are refused before anything is opened:
 * on Windows, only opening `\\host\share` already contacts that computer and can offer it the user's sign-in. The check is the
 * same on every system, so a scenario that works on one works on all.
 */
export function accountFile(scenarioFile: string, path: string): string {
  if (/^[\\/]/.test(path) || /^[a-z]:/i.test(path)) {
    throw new ScenarioError([`account: the path "${path}" must be relative to the scenario file, like "account.json" or "../account.json"`])
  }
  return resolve(dirname(scenarioFile), path)
}

/** The bytes of an ordinary file. A folder, a device or a pipe is refused, because reading one may never end. */
export function readFileBytes(path: string): Buffer {
  let isFile: boolean
  try {
    isFile = statSync(path).isFile()
    if (isFile) return readFileSync(path)
  } catch (cause) {
    throw new ScenarioError([`cannot read ${path}: ${(cause as Error).message}`])
  }
  throw new ScenarioError([`cannot read ${path}: it is not a file`])
}

/** Parses JSON, or says where it is wrong without repeating what the file holds: it may not be the file the user had in mind. */
export function parseJsonFile(bytes: Buffer, path: string): unknown {
  let json: unknown
  try {
    // Scanner exports written on Windows often start with a byte-order mark.
    json = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  } catch (cause) {
    const at = /position \d+( \(line \d+ column \d+\))?/.exec((cause as Error).message)?.[0]
    throw new ScenarioError([`${path} is not valid JSON${at === undefined ? '' : ` (at ${at})`}`])
  }
  if (isDeeperThan(json, MAX_DEPTH)) throw new ScenarioError([`${path} is nested too deeply (more than ${MAX_DEPTH} levels)`])
  return json
}

/** Level by level instead of recursively, so a deep file cannot overflow the stack here. */
function isDeeperThan(json: unknown, limit: number): boolean {
  let level: unknown[] = [json]
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > limit) return true
    const next: unknown[] = []
    for (const value of level) if (typeof value === 'object' && value !== null) for (const inner of Object.values(value)) next.push(inner)
    level = next
  }
  return false
}
