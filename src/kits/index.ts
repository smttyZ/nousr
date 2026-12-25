import { Acheron } from './acheron'
import { Anaxa } from './anaxa'
import { Castorice, makeCastorice } from './castorice'
import { type AfterOrder, Cyrene, makeCyrene } from './cyrene'
import { Hyacine } from './hyacine'
import { DanHengPT } from './danHengPT'
import { FuXuan } from './fuXuan'
import { JingYuan } from './jingYuan'
import { Jiaoqiu } from './jiaoqiu'
import { HimekoNova } from './himekoNova'
import { MortenaxBlade } from './mortenaxBlade'
import { Ashveil } from './ashveil'
import { Evernight } from './evernight'
import { YaoGuang } from './yaoGuang'
import { Sparxie } from './sparxie'
import { Evanescia } from './evanescia'
import { SilverWolfLv999 } from './silverWolfLv999'
import { Phainon } from './phainon'
import { Cerydra } from './cerydra'
import { Hysilens } from './hysilens'
import { Cipher } from './cipher'
import { AventurineWaveflair } from './aventurineWaveflair'
import { AeonAha } from './aeonAha'
import { Pearl } from './pearl'
import { Mydei } from './mydei'
import { Aglaea } from './aglaea'
import { TheDahlia } from './theDahlia'
import { Rappa } from './rappa'
import { Firefly } from './firefly'
import { Fugue } from './fugue'
import { TrailblazerElation, TrailblazerElationStelle } from './trailblazerElation'
import { Gilgamesh } from './gilgamesh'
import { RinTohsaka } from './rinTohsaka'
import { Archer } from './archer'
import { Saber } from './saber'
import { Jade } from './jade'
import { Misha } from './misha'
import { Robin } from './robin'
import { TrailblazerHarmony, TrailblazerHarmonyStelle } from './trailblazerHarmony'
import { Serval } from './serval'
import { Boothill } from './boothill'
import { TrailblazerRemembrance, TrailblazerRemembranceStelle } from './trailblazerRemembrance'
import { BlackSwan } from './blackSwan'
import { Sampo } from './sampo'
import { Sparkle } from './sparkle'
import { Hanya } from './hanya'
import { DrRatio } from './drRatio'
import { Moze } from './moze'
import { Aventurine } from './aventurine'
import { Gepard } from './gepard'
import { RuanMei } from './ruanMei'
import { Asta } from './asta'
import { Argenti } from './argenti'
import { TrailblazerDestruction, TrailblazerDestructionStelle } from './trailblazerDestruction'
import { Gallagher } from './gallagher'
import { Lingsha } from './lingsha'
import { March7thHunt } from './march7thHunt'
import { TrailblazerPreservation, TrailblazerPreservationStelle } from './trailblazerPreservation'
import { Yunli } from './yunli'
import { Clara } from './clara'
import { Feixiao } from './feixiao'
import { Topaz } from './topaz'
import { Kafka } from './kafka'
import { Guinaifen } from './guinaifen'
import { Luka } from './luka'
import { Xueyi } from './xueyi'
import { Hook } from './hook'
import { Huohuo } from './huohuo'
import { Natasha } from './natasha'
import { ImbibitorLunae } from './imbibitorLunae'
import { DanHeng } from './danHeng'
import { Seele } from './seele'
import { Sushang } from './sushang'
import { Luocha } from './luocha'
import { Bailu } from './bailu'
import { Lynx } from './lynx'
import { Bronya } from './bronya'
import { Tingyun } from './tingyun'
import { Yukong } from './yukong'
import { Jingliu } from './jingliu'
import { Blade } from './blade'
import { Yanqing } from './yanqing'
import { March7th } from './march7th'
import { Arlan } from './arlan'
import { Himeko } from './himeko'
import { Herta } from './herta'
import { Qingque } from './qingque'
import { Pela } from './pela'
import { RobinSummeretto } from './robinSummeretto'
import { SilverWolf } from './silverWolf'
import { Sunday } from './sunday'
import { TheHerta } from './theHerta'
import { Welt } from './welt'
import type { Kit } from './kit'
import type { KitOptions } from '../scenario/kitOptions'
import { Tribbie } from './tribbie'

/**
 * Every kit the simulator can run, by game character id ('1308'), with a name for error messages.
 * A scenario member whose character has no entry here cannot be simulated.
 *
 * A kit is registered only once it has been reviewed against the in-game text.
 */
export interface RegisteredKit {
  name: string
  /** The kit with its default options. */
  kit: Kit
  /**
   * For a kit that takes options (schema/kit-options/<character id>.schema.json, K25/K26): the kit for a member's options, as
   * the loader resolved them (validated, defaults filled in, keys as in the scenario file).
   */
  configure?: (options: KitOptions) => Kit
}

export const KITS: ReadonlyMap<string, RegisteredKit> = new Map(
  [
    { name: 'Acheron', kit: Acheron },
    // Reviewed 2026-11-13 (two reviews; see DESIGN.md). Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Tribbie', kit: Tribbie },
    // Reviewed 2026-11-13. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Jing Yuan', kit: JingYuan },
    // Reviewed 2026-11-14, then fixed in engine passes A and B. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Silver Wolf', kit: SilverWolf },
    { name: 'Welt', kit: Welt },
    { name: 'Dan Heng • Permansor Terrae', kit: DanHengPT },
    // Reviewed 2026-11-14/15, then fixed. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Sunday', kit: Sunday },
    { name: 'Fu Xuan', kit: FuXuan },
    { name: 'Robin • Summeretto', kit: RobinSummeretto },
    // Reviewed 2026-11-15, then fixed. Readings awaiting an in-game check are marked IN-GAME CHECK.
    {
      name: 'Castorice',
      kit: Castorice,
      configure: (o: KitOptions) => makeCastorice({ finishOnTurn: (o.netherwing_finish_turn ?? 1) as 1 | 2 | 3 }),
    },
    { name: 'Hyacine', kit: Hyacine },
    // Reviewed 2026-11-15. Readings awaiting an in-game check are marked IN-GAME CHECK; Ode to Ego, Recollection costs, Story and the Ultimate order were settled by Smitty in game, 2026-11-15.
    {
      name: 'Cyrene',
      kit: Cyrene,
      configure: (o: KitOptions) =>
        makeCyrene({
          ...(o.demiurge_order !== undefined && { demiurgeOrder: o.demiurge_order as string[] }),
          afterOrder: (o.after_order ?? 'attack') as AfterOrder,
        }),
    },
    // Reviewed 2026-11-15. Readings awaiting an in-game check are marked IN-GAME CHECK. Anaxa counts weakness types in his
    // kit (K28); The Herta aims her Enhanced Skill at the most Interpretation (K30).
    { name: 'The Herta', kit: TheHerta },
    { name: 'Anaxa', kit: Anaxa },
    // Reviewed 2026-12-22. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Pela', kit: Pela },
    { name: 'Jiaoqiu', kit: Jiaoqiu },
    // From version 4.7 backwards.
    { name: 'Himeko • Nova', kit: HimekoNova },
    { name: 'Mortenax Blade', kit: MortenaxBlade },
    { name: 'Ashveil', kit: Ashveil },
    { name: 'Evernight', kit: Evernight },
    { name: 'Yao Guang', kit: YaoGuang },
    { name: 'Sparxie', kit: Sparxie },
    { name: 'Evanescia', kit: Evanescia },
    { name: 'Silver Wolf LV.999', kit: SilverWolfLv999 },
    { name: 'Phainon', kit: Phainon },
    { name: 'Cerydra', kit: Cerydra },
    { name: 'Hysilens', kit: Hysilens },
    { name: 'Cipher', kit: Cipher },
    { name: 'Aventurine • Waveflair', kit: AventurineWaveflair },
    { name: 'Aeon ★ Aha', kit: AeonAha },
    { name: 'Pearl', kit: Pearl },
    { name: 'Trailblazer • Elation', kit: TrailblazerElation },
    { name: 'Trailblazer • Elation', kit: TrailblazerElationStelle },
    { name: 'Mydei', kit: Mydei },
    { name: 'Aglaea', kit: Aglaea },
    { name: 'The Dahlia', kit: TheDahlia },
    { name: 'Rappa', kit: Rappa },
    { name: 'Firefly', kit: Firefly },
    { name: 'Fugue', kit: Fugue },
    { name: 'Gilgamesh', kit: Gilgamesh },
    { name: 'Rin Tohsaka', kit: RinTohsaka },
    { name: 'Archer', kit: Archer },
    { name: 'Saber', kit: Saber },
    { name: 'Jade', kit: Jade },
    { name: 'Misha', kit: Misha },
    { name: 'Robin', kit: Robin },
    { name: 'Trailblazer • Harmony', kit: TrailblazerHarmony },
    { name: 'Trailblazer • Harmony', kit: TrailblazerHarmonyStelle },
    { name: 'Serval', kit: Serval },
    { name: 'Boothill', kit: Boothill },
    { name: 'Trailblazer • Remembrance', kit: TrailblazerRemembrance },
    { name: 'Trailblazer • Remembrance', kit: TrailblazerRemembranceStelle },
    { name: 'Black Swan', kit: BlackSwan },
    { name: 'Sampo', kit: Sampo },
    { name: 'Sparkle', kit: Sparkle },
    { name: 'Hanya', kit: Hanya },
    { name: 'Dr. Ratio', kit: DrRatio },
    { name: 'Moze', kit: Moze },
    { name: 'Aventurine', kit: Aventurine },
    { name: 'Gepard', kit: Gepard },
    { name: 'Ruan Mei', kit: RuanMei },
    { name: 'Asta', kit: Asta },
    { name: 'Argenti', kit: Argenti },
    { name: 'Trailblazer • Destruction', kit: TrailblazerDestruction },
    { name: 'Trailblazer • Destruction', kit: TrailblazerDestructionStelle },
    { name: 'Gallagher', kit: Gallagher },
    { name: 'Lingsha', kit: Lingsha },
    { name: 'March 7th • The Hunt', kit: March7thHunt },
    { name: 'Trailblazer • Preservation', kit: TrailblazerPreservation },
    { name: 'Trailblazer • Preservation', kit: TrailblazerPreservationStelle },
    { name: 'Yunli', kit: Yunli },
    { name: 'Clara', kit: Clara },
    { name: 'Feixiao', kit: Feixiao },
    { name: 'Topaz & Numby', kit: Topaz },
    { name: 'Kafka', kit: Kafka },
    { name: 'Guinaifen', kit: Guinaifen },
    { name: 'Luka', kit: Luka },
    { name: 'Xueyi', kit: Xueyi },
    { name: 'Hook', kit: Hook },
    { name: 'Huohuo', kit: Huohuo },
    { name: 'Natasha', kit: Natasha },
    { name: 'Dan Heng • Imbibitor Lunae', kit: ImbibitorLunae },
    { name: 'Dan Heng', kit: DanHeng },
    { name: 'Seele', kit: Seele },
    { name: 'Sushang', kit: Sushang },
    { name: 'Luocha', kit: Luocha },
    { name: 'Bailu', kit: Bailu },
    { name: 'Lynx', kit: Lynx },
    { name: 'Bronya', kit: Bronya },
    { name: 'Tingyun', kit: Tingyun },
    { name: 'Yukong', kit: Yukong },
    { name: 'Jingliu', kit: Jingliu },
    { name: 'Blade', kit: Blade },
    { name: 'Yanqing', kit: Yanqing },
    { name: 'March 7th', kit: March7th },
    { name: 'Arlan', kit: Arlan },
    { name: 'Himeko', kit: Himeko },
    { name: 'Herta', kit: Herta },
    { name: 'Qingque', kit: Qingque },
  ].map((entry): [string, RegisteredKit] => [entry.kit.characterId, entry]),
)

/**
 * The kit for a game character id, or an error that lists the kits that exist. With `options` (a member's resolved kit options),
 * the kit configured for them; a kit that takes no options must not be given any.
 */
export function kitFor(characterId: string, kits: ReadonlyMap<string, RegisteredKit> = KITS, options?: KitOptions): Kit {
  const entry = kits.get(characterId)
  if (!entry) throw new Error(`No kit for character ${characterId}. Kits that exist: ${describeKits(kits)}`)
  if (options === undefined) return entry.kit
  if (!entry.configure) throw new Error(`The kit for ${characterId} (${entry.name}) takes no kit options, but the scenario has a schema for them`)
  return entry.configure(options)
}

/** "1308 (Acheron), ..." */
export function describeKits(kits: ReadonlyMap<string, RegisteredKit> = KITS): string {
  if (kits.size === 0) return '(none)'
  return [...kits.entries()].map(([id, { name }]) => `${id} (${name})`).join(', ')
}
