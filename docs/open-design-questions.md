# Open design questions

One list for Smitty, for whenever. **None of these is urgent:** every kit runs today with the choice in "Now", and each choice is written in
the kit's header. They come from the kits written on 2026-12-22. Answer in any order, by number ("7: B").

Labels as in CLAUDE.md. **Effect** says what the present choice does to a result, with a number where one is known.

## The ones that change results most

**1. [Design · big] When may an Ultimate go off inside a turn?** (Archer, Boothill, Blade)
- Now: a turn that goes on (Archer's Skill again and again, Blade's Skill then his Enhanced Basic ATK) has no gap in which an ally can use an Ultimate.
- Effect: an Ultimate that becomes ready halfway waits for the turn's end, so buffs arrive one attack late.
- A: keep it. B: a kit opens the Ultimate window itself between two such actions (`battle.ultimateWindow()`).
- Recommended: B.

**2. [Design · big] Actions that happen only with a chance** (Clara, Yunli, Yanqing, March 7th, Aventurine)
- Now: a counter that happens 29% of the time deals 29% of its damage, but counts as one whole Follow-Up ATK for everything that counts actions.
- Effect: Duran's stacks, Robin's energy and the like come too often next to these characters.
- A: keep it. B: `performAction(..., { chance })`, which the listeners weigh.
- Recommended: B.

**3. [Design · big] "Is an enemy next?" in a rotation** (Yunli; useful for Clara, Aventurine and every counter)
- Now: a rule cannot ask it, so Yunli uses her Ultimate as soon as she has the energy.
- Effect on one enemy: 652% ATK if an enemy attacks before the next turn ends, 220% if not.
- A: keep it. B: a condition `next_is_enemy` for every policy. C: Yunli waits by herself.
- Recommended: B.

**4. [Design · big] Weaknesses that differ per enemy, and implanted ones** (The Dahlia, Anaxa, Silver Wolf, Firefly, Archer, Boothill)
- Now: weaknesses are one list for all enemies. Implants are known only to the kits that ask for them (`src/kits/weaknessImplants.ts`).
- Effect: with `weaknesses: "all"` none. With a real boss's list, a teammate of the implanted type does no toughness damage.
- A: keep it. B: each enemy has its own set, and an implant adds to it.
- Recommended: B, before the first boss with real weaknesses.

**5. [Design · big] A second toughness bar** (Fugue's Cloudflame Luster)
- Now: not modelled. Effect: Fugue's teams get no Exo-Toughness Break and less Super Break, so she reads low.
- A: keep it. B: an extra bar in `src/battle/enemies.ts`, which opens when the first is broken.
- Recommended: B.

**6. [Design · big] Weakened enemies hit softer** (Gallagher, Huohuo, Natasha, Pearl, and others)
- Now: "ATK reduced by 15%" is put on the enemy and counts as a debuff, but its attacks stay as strong.
- Effect: allies lose a little too much HP. Damage changes only through HP effects.
- A: keep it. B: an enemy's attack reads its ATK debuffs.
- Recommended: B.

**7. [Design · big] Random Freeze** (Misha, Yanqing, March 7th)
- Now: Freeze from a random hit deals its expected Frozen damage, and the enemy does not lose its turn.
- A: keep it. B: an expected delay (chance x one turn). C: freeze when the chance is at least one half.
- Recommended: B.

**8. [Design · big] Equipment that deals damage of its own** (Long May Rainbows Adorn the Sky, 23042; Hidden Shadow, 20018; We Will Meet Again, 21029; This Is Me!, 21030)
- Now: a light cone cannot add an extra hit, so the memosprite's Additional DMG is missing: 250% of the HP consumed (at S1), 500 base damage for 200 HP.
  Hidden Shadow, We Will Meet Again and This Is Me! stop a run on a character of their Path. Hidden Shadow at S5 with 2,000 ATK is 2,400 base damage on
  each Basic ATK after a Skill.
- A: keep it. B: `extraHits` for equipment, as kits have: settles the first three. C: B, and base damage added to an ability's own hits, which This Is Me! needs
  (120% of DEF on the Ultimate, once per enemy, at S5: 3,600 with 3,000 DEF); it changes the kernel adapter.
- Recommended: B now, C only if someone wants This Is Me!.

**9. [Design · big] Pearl's Repellency and her Technique's leader**
- Now: absorbing 60% of the damage and spending Certified Banger for it is not modelled, and the Technique counts Pearl as the leader.
- A: keep it. B: a damage-absorbing hook, and a kit option for the leader.
- Recommended: the option now, the hook when survival starts to matter.

## Choices a player makes: should each be a kit option?

Now each has a fixed default. Recommended for all of them: a kit option with today's default (`schema/kit-options/<id>.json`).

- **10. [Design · small] Destruction Trailblazer:** which Ultimate. Default: Blast with 2 or more enemies.
- **11. [Design · small] Sparxie and Archer:** how many Skills in one turn, or how many Skill Points to leave for the team.
- **12. [Design · small] Hysilens:** which of her states goes on first.
- **13. [Design · small] The Dahlia:** who the first partner is. Default: the highest Break Effect.
- **14. [Design · small] Remembrance Trailblazer:** who gets Mem's Support. Default: the first damage dealer, with a note in the result.

## Shared hooks

- **15. [Design · small] Healing received and healing given** (Mydei, Blade; Natasha, Lynx with a healing light cone). Now each kit adds the
  extra by itself, so others that read a heal see the smaller number. Recommended: one modifier in `Party.heal` for both sides.
- **16. [Design · small] Who an ability is aimed at.** Events do not say it, so Hanya, Tingyun, Dan Heng, A Grounded Ascent and others work it out
  from what the ability touched. Recommended: put the targets on `actionStarted`.
- **17. [Design · small] One payment from two pools** (Imbibitor Lunae: Squama Sacrosancta and Skill Points). It counts as two consumptions, so Sparkle
  gets 2 energy for one attack instead of 1. Recommended: one event.
- **18. [Design · small] Base ATK, and stats after conversions, from the kernel** (Tingyun, Robin, Cerydra, Harmony Trailblazer). Now measured by asking
  twice. Recommended: the kernel reports them.
- **19. [Design · small] SPD buffs that only the timeline knows** do not reach effects with an SPD threshold in the kernel (Space Sealing Station, In
  the Night). Recommended: pass the live SPD.
- **20. [Design · small] Shield bonuses** (Knight of Purity Palace, Self-Enshrouded Recluse). Not applied; the first stops the run with a wearer who makes a
  shield. Recommended: a shield modifier next to 15.
- **21. [Design · small] Stacks that grow inside one attack** (Swordplay). The whole attack has the stacks it started with; Seele's first Skill on a
  target misses about 34 points of DMG bonus at S5. Recommended: keep it, as a known approximation.

## One rule for several kits

- **22. [Design · small] Damage over time with a base chance below 100%** (Asta 80%, Guinaifen 80%). Fribbels scales the damage by the chance to land against
  the enemy's Effect RES; NouSR's rule is that debuffs always land. At 30% Effect RES and no Effect Hit Rate that is x0.56. Recommended: keep Fribbels' price,
  and write it down as the one exception.
- **23. [Design · small] Who gets the buff of Past and Future and But the Battle Isn't Over.** Now the next ally to start a turn; the script picks the top of the
  action order when the Skill is used. Recommended: the script's way, for both, after in-game check 72.
- **24. [Design · small] Two Freezes on one enemy** both deal their damage. Recommended: wait for in-game check 71.
- **25. [Design · small] Black Swan's Technique** gives 1 Arcana per enemy; tried again and again at half the chance, it is about 2.09 on average. Recommended: 2.09.
- **26. [Design · small] Aventurine's Technique** uses players' observed odds (30 / 60 / 10%), DEF +34.8% on average. Recommended: keep it.
- **27. [Design · small] A random enemy at the start** (Topaz's Proof of Debt, Hanya's Burden) is the primary one, the best case. Recommended: keep it.
- **28. [Design · small] Evanescia's E1 count, and the Elation Trailblazer's Technique** (20% or 30% Elation in two places of the text). Recommended: as built (20%).
- **29. [Design · small] CRIT stacks inside one attack** (Final Victor, 21037). Stacks from an attack count from the next attack on, so a 5-hit attack at 70% CRIT
  Rate from 0 stacks misses about 11% CRIT DMG (S1); later attacks are right. Recommended: keep it; the other way is pricing an attack hit by hit.

## To review

- **Standard builds.** 80 of the 94 are drafts: sets follow Fribbels where it has a first choice, and everything marked `GUESS` in
  `data/standard-builds/*.json` is a guess. They decide how characters compare, so look at a character's file before you trust a comparison with it.

## Decided while building (tell me if you see one differently)

These followed the game's text or script, so they were built without asking:

- `Battle.countAsFollowUp`: actions that also count as launching a Follow-Up ATK (Feixiao, Moze, Topaz, Aventurine • Waveflair, Mortenax Blade's E2).
- `Enemies.extendBreak`: Ruan Mei's Rebloom keeps the break and delays the enemy.
- `dotDealing` and `dots.detonate(..., type)`: Guinaifen's Firekiss, and setting off one kind of damage over time.
- The Preservation Trailblazer deals Fire damage; Fribbels' file says Physical. Worth reporting to Fribbels.
- A light cone for another Path gives its base stats only, with a note in the result.
- `sp_before` and `sp_after` in the result may be fractions.
