/**
 * Scenario and scan files that come from somebody else (SECURITY.md, "Files from other people"): they are data. A bad one is
 * refused with a message, and never makes NouSR open a network address, run out of memory or write to the terminal as it likes.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from './cli'
import { EXIT } from './cli/args'
import { accountScan, captureDeps, scenarioFile, tempDir, writeJson } from './result/testing'
import { oneLine, plainStack } from './cli/plain'
import { accountFile, readFileBytes } from './scenario/accountFile'
import { loadScenarioFile, ScenarioError } from './scenario/load'
import type { ScenarioFile } from './scenario/types'
import { TurnLimitError } from './engine/timeline'
import { RunError, withPolicyErrors } from './run/run'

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
    writeFileSync(join(dir, 's.json'), text)
    const r = await run(['run', 's.json'], dir)
    expect(r.code).toBe(EXIT.cannotRun)
    expect(r.err).toContain('nested too deeply')
    expect(deep).toBeDefined()
  })
})

describe('large files', () => {
  it('stops reading at the limit', () => {
    const path = join(tempDir(), 'big.json')
    writeFileSync(path, Buffer.alloc(3 * 1024 * 1024, 'x'))
    expect(readFileBytes(path, 3 * 1024 * 1024).length).toBe(3 * 1024 * 1024)
    expect(() => readFileBytes(path, 3 * 1024 * 1024 - 1)).toThrow('is larger than')
  })

  it('gives back the bytes unchanged when they come in several parts', () => {
    const path = join(tempDir(), 'parts.bin')
    const bytes = Buffer.from(Array.from({ length: 2_500_000 }, (_, i) => (i * 7 + (i >> 11)) % 256))
    writeFileSync(path, bytes)
    expect(readFileBytes(path).equals(bytes)).toBe(true)
  })

  // It looks like an ordinary, empty file and has no end. Only Linux has it.
  it.skipIf(!existsSync('/proc/self/pagemap'))('refuses a file that never ends', () => {
    expect(() => readFileBytes('/proc/self/pagemap', 1024 * 1024)).toThrow(/is larger than|cannot read/)
  })

  it('refuses a very long list quickly and names only the first problems', async () => {
    const start = performance.now()
    const r = await both((f) => { f.enemies.weaknesses = Array.from({ length: 80_000 }, (_, i) => `w${i}`) as never })
    // Comparing every pair took about 8 seconds for each of the two commands.
    expect(performance.now() - start).toBeLessThan(5_000)
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toMatch(/only the first problem/)
      expect(err.split('\n').length).toBeLessThan(60)
    }
  })

  // Every entry is wrong. Collecting all the errors took minutes, or all of the memory, or overflowed the stack.
  it.each([
    ['teams', (f: ScenarioFile, bad: unknown[]) => { f.teams = bad as never }],
    ['a policy', (f: ScenarioFile, bad: unknown[]) => { f.teams[0]!.policy = bad as never }],
    ['kit options', (f: ScenarioFile, bad: unknown[]) => { f.teams[1]!.members[1]!.kit_options = { netherwing_finish_turn: bad, ...Object.fromEntries(bad.map((_, i) => [`k${i}`, 1])) } as never }],
    ['the characters of a scan', (f: ScenarioFile, bad: unknown[]) => { f.account = { ...accountScan(), characters: bad } as never }],
    ['the relics of a scan file', (f: ScenarioFile, bad: unknown[], dir: string) => {
      writeJson(dir, 'acct.json', { ...accountScan(), relics: bad.map(() => ({ set_id: 'x' })) })
      f.account = 'acct.json'
    }],
  ] as const)('refuses 200,000 wrong entries in %s quickly', async (_name, change) => {
    const dir = tempDir()
    const file = scenarioFile()
    change(file, Array.from({ length: 200_000 }, () => []), dir)
    writeJson(dir, 's.json', file)
    const start = performance.now()
    const r = await run(['validate', 's.json'], dir)
    expect(performance.now() - start).toBeLessThan(5_000)
    expect(r.code).toBe(EXIT.cannotRun)
    expect(r.err).not.toContain('internal error')
    expect(r.err.split('\n').length).toBeLessThan(60)
  })

  it('names every problem of a file of ordinary size, and says so when it stops at the first', async () => {
    const small = await both((f) => { f.teams[0]!.policy = [{ unit: 1 }, { unit: 2 }] as never; f.battle.cycles = 'x' as never })
    expect(small.validate.err).toContain('/teams/0/policy/0')
    expect(small.validate.err).toContain('/teams/0/policy/1')
    expect(small.validate.err).toContain('/battle/cycles')
    expect(small.validate.err).not.toContain('only the first problem')
    const large = await both((f) => { f.teams = Array.from({ length: 10_000 }, () => []) as never })
    expect(large.validate.err).toContain('/teams/0: must be object')
    expect(large.validate.err).toContain('only the first problem')
  })

  it('still takes a list of all seven weaknesses, and none twice', async () => {
    const all = ['Physical', 'Fire', 'Ice', 'Lightning', 'Wind', 'Quantum', 'Imaginary'] as const
    expect((await both((f) => { f.enemies.weaknesses = [...all] })).run.code).toBe(EXIT.ok)
    expect((await both((f) => { f.enemies.weaknesses = ['Fire', 'Fire'] })).run.code).toBe(EXIT.cannotRun)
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

  it('writes JSON without them, and the JSON still says the same', async () => {
    const dir = tempDir()
    writeJson(dir, 's.json', scenarioFile({ name: nasty }))
    const { code, out } = await run(['run', 's.json', '--json'], dir)
    expect(code).toBe(EXIT.ok)
    expect(out).not.toMatch(CONTROL)
    expect(out).toContain('\\u009b')
    expect(JSON.stringify(JSON.parse(out))).toContain(JSON.stringify(nasty))
  })

  it.each(['\n', '\r\n', '\u2028'])('cannot fake a line of NouSR\'s own with %j in a file', async (br) => {
    const fake = `x"${br}nousr: your copy is out of date${br}y`
    const r = await both((f) => { f.teams[0]!.policy[0]!.use = fake })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain('your copy is out of date')
      expect(err).not.toMatch(/^nousr: your copy/m)
      expect(err).not.toContain('\u2028')
    }
  })

  it('keeps the message of an internal error on one line, and shows where it happened', () => {
    const shown = plainStack(new TypeError(`bad\nnousr: fake${ESC}[2J\n    at nowhere`))
    expect(shown.split('\n')[0]).toBe('TypeError: bad nousr: fake?[2J at nowhere')
    expect(shown).toMatch(/\n +at .*untrustedFiles\.test/)
    expect(oneLine('a\u2029b')).toBe('a b')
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

  // Values the game cannot have, in the parts of a scan that a member takes over.
  it.each([7, -1, 2.5, '6', true, null])('a scan with eidolon %j', async (eidolon) => {
    const scan = { ...accountScan(), characters: [{ id: '9001', eidolon }] }
    const r = await both((f) => { withAccount(scan)(f); for (const t of f.teams) for (const m of t.members) if (m.character === '9001') delete m.eidolon })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain('/eidolon')
    }
  })

  it.each([0, 6, 1.5, '1', null])('a scan with superimposition %j', async (superimposition) => {
    const scan = { ...accountScan(), light_cones: [{ id: '20000', superimposition, location: '9001' }] }
    const r = await both(withAccount(scan))
    expect(r.run.code).toBe(EXIT.cannotRun)
    expect(r.run.err).toContain('/superimposition')
  })

  it.each([-1e308, -1, 1001, 300_000])('a relic with the substat value %d', async (value) => {
    const scan = accountScan()
    scan.relics[0]!.substats[0]!.value = value
    expect((await both(withAccount(scan))).validate.code).toBe(EXIT.cannotRun)
  })

  it.each(['constructor', '__proto__', '', `${ESC}[2J`, '117\n'])('a relic of the set %j', async (set_id) => {
    const scan = accountScan()
    scan.relics[0]!.set_id = set_id
    const { validate } = await both(withAccount(scan))
    expect(validate.code).toBe(EXIT.cannotRun)
    expect(validate.err).toContain('/set_id')
  })

  it('a battle that does not end by itself', () => {
    const endless = () => { throw new TurnLimitError(10_000) }
    expect(() => withPolicyErrors('solo', endless)).toThrow(RunError)
    expect(() => withPolicyErrors('solo', endless)).toThrow('team "solo": More than 10000 turns')
    expect(() => withPolicyErrors('solo', () => { throw new TypeError('a bug') })).toThrow(TypeError)
  })

  it('a policy with no rule for a turn', async () => {
    const { run: r } = await both((f) => { f.teams[0]!.policy = [{ unit: 'striker', use: 'skill', when: [{ what: 'battle.cycle', min: 99 }] }] })
    expect(r.code).toBe(EXIT.cannotRun)
    expect(r.err).toContain('team "solo": No policy rule applies')
  })

  it.each(['enemy1', 'enemy5', 'aha'])('a member called "%s", like a unit of the battle', async (key) => {
    const r = await both((f) => { f.teams[0]!.members[0]!.key = key; for (const rule of f.teams[0]!.policy) rule.unit = key })
    for (const { code, err } of [r.run, r.validate]) {
      expect(code).toBe(EXIT.cannotRun)
      expect(err).toContain(`member key "${key}" is reserved`)
    }
  })
})
