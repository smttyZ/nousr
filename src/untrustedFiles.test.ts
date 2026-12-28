/**
 * Scenario and scan files that come from somebody else (SECURITY.md, "Files from other people"): they are data. A bad one is
 * refused with a message, and never makes NouSR open a network address, run out of memory or write to the terminal as it likes.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from './cli'
import { EXIT } from './cli/args'
import { accountScan, captureDeps, scenarioFile, tempDir, writeJson } from './result/testing'
import { accountFile } from './scenario/accountFile'
import { loadScenarioFile, ScenarioError } from './scenario/load'
import type { ScenarioFile } from './scenario/types'

const ESC = String.fromCharCode(27)

async function run(argv: string[], dir: string) {
  const io = captureDeps(dir)
  const code = await main(argv, io.deps)
  return { code, out: io.out(), err: io.err() }
}

/** Runs and validates one changed scenario. `change` edits the parsed file. */
async function both(change: (file: ScenarioFile) => void, dir = tempDir()) {
  const file = scenarioFile()
  change(file)
  writeJson(dir, 's.json', file)
  return { run: await run(['run', 's.json'], dir), validate: await run(['validate', 's.json'], dir) }
}

const withAccount = (account: unknown) => (file: ScenarioFile) => { file.account = account as ScenarioFile['account'] }

describe('the account path of a scenario', () => {
  // The first two make Windows contact another computer, which can be offered the user's sign-in.
  it.each([
    ['a network share', '\\\\files.example\\share\\acct.json'],
    ['a network share with forward slashes', '//files.example/share/acct.json'],
    ['a Windows device path', '\\\\?\\C:\\acct.json'],
    ['a full Windows path', 'C:\\Users\\someone\\acct.json'],
    ['another drive without a slash', 'Z:acct.json'],
    ['a full path', '/etc/passwd'],
    ['a path from the root of the drive', '\\acct.json'],
  ])('refuses %s without opening it', async (_name, path) => {
    expect(() => accountFile(join(tempDir(), 's.json'), path)).toThrow(ScenarioError)
    const r = await both(withAccount(path))
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain('must be relative to the scenario file')
      expect(err).not.toMatch(/ENOENT|UNKNOWN|cannot read/)
    }
  })

  it('still reads one next to the scenario, in a folder below and in a folder above', async () => {
    const dir = tempDir()
    writeJson(dir, 'acct.json', accountScan())
    writeJson(dir, 'teams/below/acct.json', accountScan())
    for (const account of ['../acct.json', 'below/acct.json', './below/acct.json']) {
      const file = scenarioFile({ account })
      const path = writeJson(dir, 'teams/s.json', file)
      expect((await run(['run', 'teams/s.json'], dir)).code).toBe(EXIT.ok)
      expect(loadScenarioFile(path).scanSource).toBeDefined()
    }
  })

  it('refuses something that is not a file', async () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'folder'))
    const r = await both(withAccount('folder'), dir)
    expect(r.run.code).toBe(EXIT.cannotRun)
    expect(r.run.err).toContain('is not a file')
  })

  it('does not repeat what is in a file that is not a scan', async () => {
    const dir = tempDir()
    writeJson(dir, 'x', 'unused')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 'diary.txt'), 'SECRET words')
    const r = await both(withAccount('diary.txt'), dir)
    expect(r.run.code).toBe(EXIT.cannotRun)
    expect(r.run.err).toContain('is not valid JSON')
    expect(r.run.err).not.toContain('SECRET')
  })
})

describe('sizes', () => {
  it.each([101, 2_000, 1_000_000_000, 4_294_967_296])('refuses %d cycles', async (cycles) => {
    const r = await both((f) => { f.battle.cycles = cycles })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain('cycles')
    }
  })

  it('runs 100 cycles', async () => {
    expect((await both((f) => { f.battle.cycles = 100 })).run.code).toBe(EXIT.ok)
  })

  it('refuses a file nested thousands of levels deep', async () => {
    let deep: unknown = 1
    for (let i = 0; i < 6_000; i++) deep = { a: deep }
    // JSON.stringify would overflow on it, so the text is built by hand.
    const dir = tempDir()
    const text = JSON.stringify(scenarioFile()).replace('"members":[{', `"members":[{"kit_options":${'{"a":'.repeat(6_000)}1${'}'.repeat(6_000)},`)
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 's.json'), text)
    const r = await run(['run', 's.json'], dir)
    expect(r.code).toBe(EXIT.cannotRun)
    expect(r.err).toContain('nested too deeply')
    expect(deep).toBeDefined()
  })
})

describe('text that reaches the terminal', () => {
  const nasty = `x${ESC}]0;title${String.fromCharCode(7)}${ESC}[2Jy\rz${String.fromCharCode(0x9b)}31m${String.fromCharCode(0x202e)}`
  // Everything but tab and newline, and the marks that turn text around.
  const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/

  it('shows a scenario name without its control characters', async () => {
    const { run: r } = await both((f) => { f.name = nasty })
    expect(r.code).toBe(EXIT.ok)
    expect(r.out).toContain('Scenario: x')
    expect(r.out).not.toMatch(CONTROL)
  })

  it('keeps a name with a line break on one line', async () => {
    const { run: r } = await both((f) => { f.name = 'one\nTotal damage 999' })
    expect(r.out).toContain('Scenario: one Total damage 999')
  })

  it('shows error messages without them', async () => {
    const r = await both((f) => { f.battle.period = nasty })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).not.toMatch(CONTROL)
    }
  })
})

describe('malformed files are refused, not reported as a bug in NouSR', () => {
  it.each(['characters', 'light_cones'] as const)('a scan with an empty entry in %s', async (list) => {
    const scan = accountScan() as unknown as Record<string, unknown[]>
    scan[list] = [null, ...scan[list]!]
    const { run: r } = await both(withAccount(scan))
    expect(r.code).toBe(EXIT.cannotRun)
    expect(r.err).toContain(list)
  })

  it.each(['__proto__', 'constructor', 'toString', 'dance'])('a rule that uses "%s"', async (use) => {
    const r = await both((f) => { f.teams[0]!.policy[0]!.use = use })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain(`has no action "${use}"`)
    }
  })

  it('a condition on something nothing publishes', async () => {
    const r = await both((f) => { f.teams[0]!.policy[0]!.when = [{ what: 'team.constructor', min: 1 }] })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain('Unknown quantity')
    }
  })

  it('an enemy profile that does not exist, or whose id is a path', async () => {
    for (const profile of ['no-such-profile', '../../package']) {
      const r = await both((f) => { f.enemies.profile = profile })
      expect(r.run.code).toBe(EXIT.cannotRun)
      expect(r.validate.code).toBe(EXIT.cannotRun)
      expect(r.run.err).not.toContain('internal error')
    }
  })
})
