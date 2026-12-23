import type { Kit } from '../kits/kit'

/**
 * The Path each light cone is for (Fribbels' `game_data.json` at the pinned commit, which is the game's `AvatarBaseType`). A wearer of
 * another Path gets the base stats and nothing of the passive: "Only applicable to characters of the corresponding Path". The loader
 * (src/run/run.ts) asks this once for every member, and Fribbels drops the passive the same way (`lightConeConditionalsResolver.ts`).
 */
const BY_PATH: Partial<Record<Kit['path'], string>> = {
  Abundance: `
    20001 20008 20015 21000 21007 21014 21021 21028 21035 21048 21055 22001 23008 23013 23017 23032
  `,
  Destruction: `
    20002 20009 20016 21005 21012 21019 21026 21033 21038 21042 21058 22003 23002 23009 23014 23015 23025 23030 23039 23044
    23045 23062 24000
  `,
  Elation: `
    20023 20024 21064 21065 21066 22007 22009 23053 23054 23055 23057 23058 23064 23065 24006
  `,
  Erudition: `
    20006 20013 20020 21006 21013 21020 21027 21034 21040 21045 21060 22004 23000 23010 23018 23028 23033 23037 23041 23060
    23061 24004
  `,
  Harmony: `
    20005 20012 20019 21004 21011 21018 21025 21032 21036 21046 21056 22002 22005 23003 23019 23021 23026 23034 23038 23048
  `,
  Hunt: `
    20000 20007 20014 21003 21010 21017 21024 21031 21037 21047 21062 22008 23001 23012 23016 23020 23027 23031 23046 23056
    24001
  `,
  Nihility: `
    20004 20011 20018 21001 21008 21015 21022 21029 21041 21044 21061 22000 23004 23006 23007 23022 23024 23029 23035 23043
    23047 23050 23059 24003
  `,
  Preservation: `
    20003 20010 20017 21002 21009 21016 21023 21030 21039 21043 21053 23005 23011 23023 23051 24002
  `,
  Remembrance: `
    20021 20022 21050 21051 21052 21054 21057 22006 23036 23040 23042 23049 23052 23063 24005
  `,
}

const PATHS = new Map<string, Kit['path']>()
for (const [path, ids] of Object.entries(BY_PATH)) for (const id of ids.trim().split(/\s+/)) PATHS.set(id, path as Kit['path'])

/** Undefined for an id the table does not know (a test's own light cone). */
export const lightConePath = (id: string): Kit['path'] | undefined => PATHS.get(id)
