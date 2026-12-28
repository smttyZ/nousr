/**
 * Text for a terminal, with what could steer the terminal shown as "?": control characters (escape codes, bell, carriage return)
 * and the marks that reverse the direction of text. Names in a scenario can hold any of them. Tabs and line breaks stay.
 */
export function plain(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, '?')
}

/** A name on one line, so it cannot look like a line of NouSR's own. The caller still cleans the whole text with `plain`. */
export const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, ' ')
