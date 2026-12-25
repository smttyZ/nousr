# Agent ledger

> **Why this file is public.** NouSR was built with AI coding agents under the maintainer's direction: the lead session runs
> on Claude Opus, subagents on Sonnet and Haiku, and a Fable model has also done review. This ledger records each
> subagent run (what it did, what it cost, what was found wrong with its work afterwards) so the project's use of agents can be
> checked and learned from rather than taken on trust. It is kept public for that reason, and as an example for contributors who
> work with agents. The rows are a record: they are not edited after the fact. See also [agent-briefs/](agent-briefs/README.md).

One row per subagent run, kept as we go, so a scorecard per model (Haiku, Sonnet, ...) can be charted at the end.
Requested by Smitty, 2026-11-16. Side sessions (separate Claude Code sessions on their own branches) are listed apart:
they run on the lead's model and do their own delegating.

Columns:
- **Tokens / tools / minutes:** from the harness's completion notice ("—" when it wasn't shown).
- **Found later:** errors in the agent's own work that a reviewer or the lead found afterwards. "Clean" means none found.
- **Mutations:** for writers, how many deliberate breakages its tests caught; for reviewers, how many they ran.

## Subagents

| Date | Model | Job | Tokens | Tools | Min | Found later | Mutations | Notes |
|---|---|---|---|---|---|---|---|---|
| 2026-11-13 | Haiku | Tribbie kit (pilot) | — | — | — | 6 modelling errors (deep review) | — | Passed its own tests. Led to "Sonnet for kits" (memory: subagent-models) |
| 2026-11-13/14 | Haiku ×3 | 15 relic-set modules | 266k–342k each | — | — | 1 medium, 1 low-medium error; 2 over-cautious refusals (Sonnet review) | — | Good at honest refusals; missed engine semantics |
| 2026-11-15 | Sonnet | Review: Castorice kit | 213k | 47 | 10.5 | Reviewer: 5 bugs found (B1–B5), no wrong numbers | ran 41, 31 caught | Found the rounded Cyrene rate, the healed-event leak |
| 2026-11-15 | Sonnet | Review: Hyacine kit | 210k | 31 | 10.3 | Reviewer: 6 items, no wrong numbers | ran 34, ~17 caught | Found missing Technique, Ultimate order question |
| 2026-11-15 | Sonnet | Hyacine review fixes + ~20 tests | — | — | — | Clean (lead verified) | 20 run, 18 killed, 2 equivalent | |
| 2026-11-15 | Sonnet | WRD + Amphoreus memosprite modules | 229k | 69 | 14.0 | Clean (lead read the logic) | 24 run, all killed | Flagged stale wording in 3 other modules |
| 2026-11-15 | Sonnet | Write: Cyrene kit + This Love, Forever | 413k | 33* | 15.2* | 1 reading arguably wrong (Ode to Ego; settled in game), 4 surviving mutants, Robin Ode gap | 22 run, all caught | *after resume; first run hit the usage limit |
| 2026-11-15 | Sonnet | Review: Cyrene kit + end-to-end run | 224k | 51 | 19.1 | Reviewer: standard-build bug (not the writer's file), Robin gap | ran 22, 17 caught | First full Castorice-team run |
| 2026-11-15 | Haiku | 4 missing Cyrene tests | 120k | 12 | 1.7 | Clean (lead verified) | 4 run, 4 killed | Tight brief, pattern work |
| 2026-11-15 | Sonnet | Apply in-game results (8 items) | 273k | 81 | 16.3 | Clean (lead verified suite) | 12 run, all killed | |
| 2026-11-15 | Sonnet | K31 technique toggles + K32 SPD at load | 257k | 82 | 22.1 | Clean; flagged its own change to an earlier decision (K14f) | ~14 run, all killed | |
| 2026-11-16 | Sonnet | Build `nousr run` CLI, results writer, packaging, CI | 266k | 86 | 21.0 | Clean so far (lead verified suite, build, real run); 1 schema field added and reported | 7 run, all caught | Fixed the stale example scenario; flagged 4 open choices |
| 2026-11-16 | Sonnet | CLI follow-ups: reaction damage, downed targets, spd_solved | 136k | 36 | 7.2 | Clean (lead verified suite, build, log sums = totals) | 3 run, all caught | 2 optional schema fields, reported |
| 2026-11-16 | Sonnet | MoC period module (step 7) | 122k | 39 | 7.0 | Clean (lead merged, suite passes) | 2 run, all caught | Linked its worktree to main's node_modules/vendor by NTFS junctions (cleanup needs care) |
| 2026-11-16 | Fable | Pre-release review: install test, 3-kit spot-check, publish safety, docs, scorecard | 219k | 66 | 9.5 | Reviewer: 1 kit discrepancy (Acheron own-Ultimate stack), personal data in git history, README order | — | Worked on main instead of the brief's commit, noticed and corrected it |
| 2026-11-16 | Sonnet | Draft rotations + 5 comparison scenarios (private) | 245k | 65 | 10.9 | Pending Smitty's approval of rotations; found 7 missing relic sets in the scan | — | Sourced KQM + Prydwen (via Tavily; Prydwen blocks direct fetch) |
| 2026-11-16 | Sonnet | Contributor docs: CONTRIBUTING, AGENTS, public CLAUDE.md, templates | 115k | 19 | 2.6 | Clean; its copy started from main, not the sprint branch (README conflict, resolved by lead) | — | Docs only |
| 2026-11-16 | Sonnet | 7 relic/planar set modules for scanned gear | 302k | 108 | 23.2 | Clean so far (lead merged, 2,033 pass); infers "Ultimate on an ally" heuristically | all 8 files mutated, all caught | Its copy started from main |
| 2026-11-16 | Sonnet | Ability and trace levels from the scan (K15); 11 kits level-aware | 472k* | 9* | 3.5* | Clean so far (lead merged, 2,093 pass) | 9 run, all caught | *figures after resuming from a usage limit; earlier part not shown |
| 2026-12-22 | Sonnet 5.6 | Write: Pela kit + Resolution Shines As Pearls of Sweat | 380k | 52 | 14.0 | Clean (lead read the logic) | 24 run, all caught; lead ran 5 more, all caught | Pilot of `sonnet-kit-pilot.md`. Lead's error: gave it unpinned game data |
| 2026-12-22 | Sonnet 5.6 | Write: Jiaoqiu kit + Those Many Springs + Prisoner set | 387k | 55 | 19.9 | No wrong numbers; 1 test gap (Ashen Roast's expiry phase), fixed by the lead | 24 run, 23 caught, 1 redundant; lead ran 8 more, 7 caught | Same brief and same data error. One kernel-adapter line to price DoT hits |
| 2026-12-22 | Sonnet 5.6 | Write: Ashveil kit + The Finale of a Lie, City of Converging Stars, Duran | 371k | 45 | 17.5 | 3 gear items one action late (script not read), fixed by the lead | 36 run, 35 caught, then 36; lead ran 5 more, all caught | Batch brief, 4 agents at once on 2 cores |
| 2026-12-22 | Sonnet 5.6 | Write: Himeko • Nova kit + A Star That Lights the Night, As Navigator, Fallen Star Anchorage | 201k | 57 | 25.0 | Clean; 1 test gap found by the lead | 30 run, 29 caught, 1 equivalent; lead ran 3 more, 2 caught | Batch brief, 4 agents at once on 2 cores |
| 2026-12-22 | Sonnet 5.6 | Write: Evernight kit + To Evernight's Stars, Arcadia | 365k | 102 | 25.0 | Light cone's DMG not tied to Noctis, fixed by the lead | 32 run, 31 caught, 1 equivalent; lead ran 5 more, all caught | Batch brief, 4 agents at once on 2 cores |
| 2026-12-22 | Sonnet 5.6 | Write: Mortenax Blade kit + Reforged in Hellfire, Divine-Querying Master Smith | 270k | 81 | 27.4 | Clean; energy store left out for lack of a hook, added by the lead | 33 run, 33 caught; lead ran 6 more, 4 caught | Batch brief, 4 agents at once on 2 cores |

## Subagents: the kit waves of 2026-12-22

All Sonnet 5.6, all "write the kit, its light cones and sets, tests and a draft standard build". From wave 3 on each worked in its own copy on
Smitty's PC (32 threads), ten or eleven at once. Mutations are the agent's own, on its final tests. **Found later** is what the lead found when
registering, or when every character was first run from scenario to result.

Wave 6 was cut off by the 5-hour usage limit, and the agents were then replaced: the first number is the interrupted agent, the second the one that
checked its work and finished; tools and minutes are the second one's.

| Wave | Kits | Tokens | Tools | Min | Mutations caught | Found later |
|---|---|---|---|---|---|---|
| 2 | Yao Guang | 381k | — | 14.2 | — | — |
| 2 | Sparxie | 203k | — | 16.6 | — | Later: fractional Skill Points stopped every `nousr run` (result format, not the kit) |
| 2 | Hysilens | 244k | — | 16.8 | — | — |
| 2 | Cipher (two sittings) | 563k | — | 15.7 | — | — |
| 2 | Cerydra | 252k | — | 18.0 | — | — |
| 2 | Evanescia | 263k | — | 18.7 | — | 1 test gap, closed by the lead |
| 2 | Phainon | 342k | — | 19.7 | — | 1 test gap, closed by the lead |
| 2 | Silver Wolf LV.999 | 284k | — | 20.3 | — | Same result-format stop as Sparxie |
| 3 | Trailblazer (Elation) | 164k | 74 | 14.6 | 29 of 29 | — |
| 3 | Mydei | 124k | 63 | 15.1 | 30 of 30 | — |
| 3 | Rappa | 251k | 85 | 16.3 | 27 of 28, 1 equivalent | — |
| 3 | Aventurine • Waveflair | 231k | 86 | 18.0 | 21 of 22, 1 equivalent | — |
| 3 | Pearl | 316k | 88 | 19.2 | 30 of 30 | — |
| 3 | Aglaea | 298k | 90 | 19.3 | 23 of 23 | — |
| 3 | Aeon ★ Aha | 254k | 89 | 19.6 | 36 of 37, 1 redundant | — |
| 3 | Fugue | 132k | 76 | 19.8 | 32 of 32 | Super Break DMG boost counted twice (light cone 23025), fixed by the lead |
| 3 | Firefly | 278k | 94 | 20.7 | 32 of 32 | Level correction counted twice on Super Break, fixed by the lead |
| 3 | The Dahlia | 317k | 98 | 20.8 | 41 of 41 | — |
| 4 | Archer | 335k | 52 | 10.2 | 24 of 24 | — |
| 4 | Trailblazer (Harmony) | 381k | 52 | 11.6 | 46 of 46 | — |
| 4 | Jade | 366k | 55 | 12.1 | 25 of 25 | — |
| 4 | Misha, Serval | 355k | 72 | 12.8 | 45 of 45 | — |
| 4 | Saber | 336k | 53 | 13.3 | 28 of 28 | — |
| 4 | Rin Tohsaka | 179k | 76 | 13.9 | 20 of 20 | — |
| 4 | Robin | 195k | 69 | 14.6 | 30 of 32, 2 equivalent | — |
| 4 | Gilgamesh | 187k | 77 | 16.7 | 19 of 19 | — |
| 4 | Boothill | 383k | 69 | 19.2 | 39 of 40, 1 equivalent | — |
| 4 | Trailblazer (Remembrance) | 274k | 83 | 20.6 | 30 of 30 | — |
| 5 | Ruan Mei, Asta | 137k | 63 | 13.8 | 56 of 56 | — |
| 5 | Argenti, Trailblazer (Destruction) | 150k | 77 | 14.0 | 37 of 37 | — |
| 5 | Gallagher, Lingsha | 216k | 88 | 16.5 | 34 of 34 | — |
| 5 | Black Swan, Sampo | 230k | 97 | 18.3 | 35 of 35 | — |
| 5 | March 7th (Hunt), Trailblazer (Preservation) | 293k | 98 | 18.8 | 49 of 49 | Found that Fribbels has the wrong element for the Trailblazer |
| 5 | Yunli, Clara | 236k | 91 | 19.0 | 28 of 28 | — |
| 5 | Feixiao, Topaz & Numby | 229k | 89 | 19.1 | 29 of 29 | — |
| 5 | Aventurine, Gepard | 284k | 108 | 19.7 | 40 of 41 | — |
| 5 | Dr. Ratio, Moze | 320k | 98 | 20.4 | 40 of 41, 1 equivalent | — |
| 5 | Sparkle, Hanya | 241k | 99 | 21.4 | 30 of 30 | Hanya refused battles with several enemies, changed by the lead |
| 6 | Huohuo, Natasha | 163k + 286k | 61 | 14.8 | 31 of 31 | — |
| 6 | Jingliu, Blade | 162k + 213k | 88 | 15.5 | 23 of 23 | — |
| 6 | Dan Heng • Imbibitor Lunae, Dan Heng | 152k + 370k | 104 | 15.4 | 28 of 28 | — |
| 6 | Kafka, Guinaifen, Luka | 144k + 344k | 68 | 11.1 | 33 of 34, 1 equivalent | Firekiss and foreign Burns waited for an engine hook, added by the lead |
| 6 | Seele, Sushang | 155k + 315k | 50 | 10.4 | 20 of 22, 2 equivalent | — |
| 6 | Bronya, Tingyun, Yukong | 172k + 251k | 93 | 18.6 | 19 of 19 | — |
| 6 | Luocha, Bailu, Lynx | 170k + 219k | 81 | 16.5 | 31 of 31 | — |
| 6 | Himeko, Herta, Qingque | 227k + 298k | 102 | 21.6 | 15 of 16, 1 equivalent | — |
| 6 | Yanqing, March 7th, Arlan | 220k + 282k | 100 | 17.1 | 30 of 30 | — |
| 6 | Xueyi, Hook | 155k + 350k | 72 | 12.5 | 22 of 22 | — |
| 6 | Ten signature light cones | 245k + 343k | 51 | 12.2 | 31 of 31 | — |

Computed from the table: 15.5M tokens in 49 jobs for 74 characters.

**The last 74 light cones** (2026-12-22, 22:00; three Sonnet agents at medium effort, on yuki at low priority):

| Light cones | Tokens | Tools | Min | Mutations (agent) | Found by the lead |
|---|---|---|---|---|---|
| 24: Nihility, Destruction, Remembrance | 150k | 62 | 14.0 | 69 of 71, then 71 | — |
| 25: Hunt, Erudition, Elation | 365k | 89 | 16.3 | 60 of 60 | 1 test gap (two wearers of 23041) |
| 25: Harmony, Abundance, Preservation | 358k | 74 | 11.9 | 50 of 50 | This Is Me! priced low without an error, now refuses |

Computed: 873k tokens, about 12k per light cone. The lead ran 20 more mutations: 18 caught, 1 equivalent, 1 test added.

| Wave | Characters | Tokens per character | Minutes per job |
|---|---|---|---|
| 2 | 8 | 316k | 17.5 |
| 3 | 10 | 236k | 18.3 |
| 4 | 11 | 272k | 14.5 |
| 5 | 20 | 117k | 18.1 |
| 6 | 25 | 209k | 15.1 |

Older characters are simpler and came two or three to an agent, so this is not a measure of the model getting better. Wave 6 counts the interrupted
work, and its tokens include the ten light cones for characters of earlier waves.

## Side sessions

| Date | Job | Branch / commit | Outcome |
|---|---|---|---|
| 2026-11-15 | The Herta + Anaxa kits | `claude/practical-khayyam-2c2d55` / b132ce4 | Done; 1,768 tests reported passing (to verify on merge). Hit a usage limit once |
| 2026-11-15 | Sunday + Dan Heng PT standard builds | `claude/focused-albattani-bf53c3` / e057d91 | Done; lead verified 1,657 pass, 1 environment skip |
| 2026-11-15 | Results report + CLI draft | `claude/jolly-shannon-4661a4` / 59f10e5 | Draft for review (12 questions) |

## Scorecard per model (Computed from the tables above, 2026-11-16)

![Subagent scorecard: Haiku and Sonnet](agent-scorecard.svg)

| Measure | Haiku | Sonnet |
|---|---|---|
| Runs | 5 (1 pilot kit, 3 relic-set runs, 1 test job) | 10 (7 writing, 3 review) |
| Tokens per run | about 258k (4 runs with a count: 3 at 266k to 342k, taken at 304k, and 120k) | 247k (2,221k over 9 runs with a count) |
| Minutes per run | 1.7 (1 run with a time) | 15.1 (135.7 over 9 runs with a time) |
| Errors found later in its own work | 8 in 5 writing runs (6 + 2), 1.6 per run; also 2 over-cautious refusals | 2 in 7 writing runs (both in the Cyrene kit), 0.29 per run |
| Deliberate breakages caught by its own tests | 4 of 4 (100%, 1 run) | 100 of 102 (98%, 7 runs; the 2 misses were equivalent mutants) |
| Breakages a separate reviewer ran against the work | not measured | 17 of 22 caught (77%) on the Cyrene kit |

How to read it: the two models did different jobs (Haiku: a pilot kit, pattern modules and a 4-test job; Sonnet: kits,
reviews, engine and CLI work), and Haiku has 5 runs, one of them timed. So this shows what happened; it is not a
like-for-like comparison. The Castorice and Hyacine reviews (31 of 41 and about 17 of 34 breakages caught) are left out
of the last row because the ledger does not say which model wrote those kits.
