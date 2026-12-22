# Brief: write one character kit (batch, from 2026-12-22)

Model: Sonnet, one agent per kit, each in its own copy of the repo. Replaces `sonnet-kit-pilot.md`; the changes come from that pilot.

## Setup
- Work only inside the copy you are given. Everything is installed.
- Put temporary files and mutation scripts in `.scratch/` inside your copy (git-ignored), never in a shared temp folder: in the first
  batch one agent ran another's mutation script. Give every mutation run a timeout (90 s); a mutation can loop for ever. On Windows end
  the whole process tree at the timeout (`taskkill /T /F /PID`), only ever your own.
- `.gamedata/` holds the pinned 4.7 tables and your character's ability script. Do not run `fetch.mjs` or `level-tables.mjs`:
  `data/levels/<id>.json` already exists.
- The machine is shared. While you work, run only your own test files and `npm run typecheck`. Run the full suite (`npm test`) once, at
  the end; the only failures allowed are the standard-build counts (each new build adds 1). Those count checks stop the test early, so
  also load your build yourself in your integration test: a mistake in it would otherwise stay hidden.
- Vitest only picks up tests under `src/`. On Windows use `npx.cmd` / `npm.cmd`, and set `$env:NODE_ENV='development'` first.

## Read first
CLAUDE.md, CONTRIBUTING.md ("How to add a kit", "How to add a light cone"), DESIGN.md's known approximations and decisions, then
`src/kits/kit.ts`, the public methods of `src/battle/battle.ts`, and the one or two existing kits closest to yours.

## Sources, in order
1. In-game text: `node tools/gamedata/kit-text.mjs <id>`, `lc-text.mjs <id>`, `lc-text.mjs --set <id>`.
2. The game's script, where the text is ambiguous: `node tools/gamedata/ability-script.mjs <id>` (`--json` prints the file's path), and
   `--lc <id>` / `--set <id>` for equipment. Settle what it can before writing an IN-GAME CHECK, and quote the event or label that
   settles it. Read it for every light cone and set you write: in the first batch 3 of 10 were built one action late or without a
   condition, and the script had the answer each time.
3. Fribbels' conditional file, for which switches the kernel reads and how it prices each hit.

## Deliver
The kit, its fake-kernel tests, a real-kernel integration test, the light cone and set modules named in your task with tests, and a
draft `data/standard-builds/<id>.json` with every choice Fribbels does not make marked GUESS. Model all eidolons and ability levels
(K15, K15a).

## Shared files: do not leave changes in them
`src/kits/index.ts`, `src/equipment/index.ts`, `src/run/run.test.ts`, `src/standard/load.test.ts`,
`src/kernel/fribbels/standardBuild.integration.test.ts`, README.md, DESIGN.md, `docs/`. Register locally if a scenario run needs it,
then restore the file, and put the exact import and entry lines in your report. Import your kit directly in your tests.

## Do not
- Edit `schema/`, `src/engine/`, `src/battle/` or `src/kernel/` (new test files there are fine).
- Commit, push, or touch the vendor submodule.
- Decide a design question. If the kit needs a new approximation, engine hook, public interface or schema field, finish the rest, make
  the unfinished part refuse or list it under NOT MODELLED, and report it as `[Design · big]` or `[Design · small]` with Today / Effect
  (a worked number) / Options / Recommendation.

## Settled rules
- Debuffs always land, base chances below 100% included. Enemies never die and carry no buffs.
- An effect that sets itself off and is not an attack is an action of kind `trigger`. Only what the text or script calls a Follow-Up
  ATK (`Insert`) is `followUp`. Additional DMG (`Pursued`) is an `additional` part, not an action.
- Shared mechanics have one home. Do not keep your own copy of any of them; if yours needs something the module lacks, report it as
  a design question:
  - Damage over time: `battle.dots` (`src/battle/dots.ts`). Define the DoT in `create`; it ticks by itself at the enemy's turn start.
    "Is this enemy under a DoT" is `battle.dots.on` / `chance`; making DoTs deal damage at once is `detonate` / `extra`.
  - Skill Points: do not gain any in `create` (the start value overwrites it; use `onBattleStart`). Listen to `skillPointsChanged`; raise the limit with `battle.raiseMaxSkillPoints`; pass `by` when you gain or spend.
  - Elation: `battle.elation` (`src/battle/elation.ts`). Give the kit an `elationSkill`, read an Elation Skill's count from
    `use.punchline` and everything else's from `certifiedBanger(unit)`.
  - Super Break DMG: `battle.superBreak.grant` with the percentage. Keep Fribbels' own switch for it off. Give multi-hit attacks
    `toughnessHits` (the split is in the ability script): hits after the one that breaks count.
  - Aha Instants: a natural one reads the live Punchline, a fixed one keeps its number; the module does both. `elationSkill.order`
    is the character's Participant ID, `PARTICIPANT_IDS` in `src/battle/elation.ts`, which also decides "a lower Participant ID".
    `setBangerTurns` changes how long a character's Certified Banger lasts, `shareCertifiedBanger` lets another character take part
    of a gain, `ahaInstantStart` / `ahaInstantEnd` carry `by`.
- An extra hit that rides on an attack, priced with the attacker's stats and not an action: `extraHits` in `teammateState` (on a
  teammate's attack) or `attackerState` (on the kit's own), dealt as an 'EXTRA' part with `battle.extraHitIndex`. It can be Additional
  DMG or Elation DMG. See `danHengPT.ts` for the pattern.
- "Repeats the ability just used" is `battle.repeatAction(unit)` from `actionStarted`, free of Skill Points.
- A summon the game calls a "battle event" (Lightning-Lord, the Souldragon) is not an "ally" for "after an ally attacks"; its actions
  carry `summon` on `actionStarted` / `actionUsed`. Look for `RemoveBattleEvent` or `ByIsBattleEventEntity` in the script. A memosprite
  is not a battle event.
- "When X uses its Skill / launches a Follow-Up ATK": `actionStarted`, so that same action already has the buff (`OnBeforeSkillUse`,
  `OnBeforeAttack`). "After X uses": `actionUsed`. Energy above the cap is announced as `energyOverflowed`.
- A debuff that reduces DEF goes in the list in `src/equipment/defDownStates.ts`; report that you added it.
- "Deals Break DMG equal to X% of its own": `battle.dealBreakDamage`. "Departs" / "cannot take action": `party.setDeparted` with
  `timeline.suspend`. An action a teammate can use on its turn: `lends`. A light cone or set can inject buffs Fribbels has no switch
  for, damage-type limited ones included (`injectedBuffs` in its attacker and teammate state), and must when Fribbels applies its own
  too widely or not at all.
- A Joint ATK is logged with the action name `joint_attack` (src/kits/aglaea.ts). Weakness Implants are listed in
  `src/kits/weaknessImplants.ts`: add yours.
- The battle caches kernel answers: a fake-kernel test must read `attackerState` / `teammateState`, not "the last request".
- Lines may end in CRLF in an existing file on Windows. Match both, and keep the file's own.
- When the text, the script and Fribbels disagree, text first, then script. The exception is the moment something happens: "after using
  the Ultimate" in a text is often `OnBeforeSkillUse` in the script, and the script decides (then the Ultimate itself has the buff). When Fribbels has no switch for something, inject the buff or
  cancel its own; do not leave a known wrong number in.
- The kernel throws when a conditional is outside its slider's range. That is a stack cap your kit missed, not something to clamp.
- Pin every duration's countdown phase (turn start or turn end) with a test. The pilot missed one.
- "After a Follow-Up ATK" reads `action.followUp`, never `kind === 'followUp'`. An action the text says "is considered as launching a
  Follow-Up ATK" is registered with `battle.countAsFollowUp` (`src/kits/topaz.ts`).
- Whether a status is a debuff: `.gamedata/AvatarStatusConfig.json` (StatusType Buff / Debuff / Other). Look before writing an IN-GAME CHECK.
- A break that goes on when the enemy would recover: `battle.enemies.extendBreak`. An enemy that loses its turn: `skipNextTurn`.
- A kit runs in an ordinary battle: 1, 3 and 5 enemies, techniques on. If something picks a random enemy and you cannot split it, use
  `battle.primary` and say so. Before you report, register your kits for a moment and run
  `src/kernel/fribbels/everyKit.integration.test.ts`, which takes every registered kit from scenario to result.
- Techniques: model what they do to the start of the battle; their own damage is left out in every kit.
- A buffed character (`ability_version` 1): level table `<id>_v1.json`, `abilityVersions: [1]`, standard build `<id>.json`, `--version 1` for
  the text and script tools (`src/kits/blackSwan.ts`).

## Report
1. Files added or changed, and the registration lines.
2. Test counts from real output, and mutations run / caught (at least 10), listing survivors.
3. Where the text, the script and Fribbels differ, and which one the kit follows.
4. IN-GAME CHECKs neither source settles, written for docs/in-game-checks.md.
5. NOT MODELLED list.
6. Design questions.
7. Where this brief was unclear, wrong or missing something.
Label factual claims Recalled, Searched or Computed. Your final message is read by the lead and must be the complete report.
