# Brief: write one character kit (pilot, 2026-12-22)

Model: Sonnet. Two agents run this brief in parallel, one kit each (Pela 1106, Jiaoqiu 1218), in separate copies of the repo.

## Setup
- Work only inside the copy you are given. Use Node 24: `export PATH=/opt/node24/bin:$PATH`. Everything is installed.
- The game tables are already in `.gamedata/`. Do not run `tools/gamedata/fetch.mjs`.
- Baseline at commit e3dcccc: typecheck and build clean, 2092 tests pass, 1 skipped.

## Read first
CLAUDE.md, CONTRIBUTING.md ("How to add a kit", "How to add a light cone"), and in DESIGN.md the known approximations and
decisions K1 to K32. Then the model kit `src/kits/castorice.ts` with its tests, and `src/kits/silverWolf.ts` and
`src/kits/welt.ts` as the nearest debuffer kits.

## Deliver
Follow CONTRIBUTING.md "How to add a kit" steps 1 to 6: the kit, its fake-kernel tests, a real-kernel integration test, the
light cone module and its test, any relic set module the standard build needs, and a draft standard build in
`data/standard-builds/` with every choice Fribbels does not make marked GUESS. Register the kit and equipment. Model all
eidolons and ability levels (K15, K15a) the way the existing kits do.

## Do not
- Edit README.md, DESIGN.md, docs/, schema/ or src/engine/. The lead makes those edits. Put proposed text in your report.
- Commit, push, or touch the vendor submodule.
- Decide a design question. If the kit needs a new approximation, engine hook, public interface or schema field, stop
  on that part, finish the rest, make the unfinished part refuse or list it under NOT MODELLED, and report it as
  `[Design · big]` or `[Design · small]` in Today / Effect / Options / Recommendation form.
- Guess an ambiguous reading silently. Mark it IN-GAME CHECK.

## Before reporting
Run mutation checks (at least 10), then `npm run typecheck`, `npm test`, `npm run build`. Report real output.

## Report
1. Files added or changed.
2. Final test counts, and mutations run / caught, listing any survivors.
3. Differences between the game text and Fribbels, and which one the kit follows.
4. IN-GAME CHECKs, written as entries for docs/in-game-checks.md.
5. NOT MODELLED list.
6. Design questions.
7. Where this brief was unclear, wrong or missing something. This is a pilot, so this matters.
Label factual claims Recalled, Searched or Computed.
