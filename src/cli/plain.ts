/**
 * Text for a terminal, with what could steer the terminal shown as "?": control characters (escape codes, bell, carriage return)
 * and the marks that reverse the direction of text. Names in a scenario can hold any of them. Tabs and line breaks stay.
 */
export function plain(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, '?')
}

/** The same for JSON, without changing what it says: the marks become \\uXXXX. JSON.stringify already does that below U+0020. */
export function plainJson(json: string): string {
  return json.replace(/[\u007F-\u009F\u2028-\u202E\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/** An error of NouSR's own with where it happened. Its message can quote a file, so that part stays on one line. */
export function plainStack(error: Error): string {
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line))
  return plain([`${error.name}: ${oneLine(error.message)}`, ...frames].join('\n'))
}

/** A name on one line, so it cannot look like a line of NouSR's own. The caller still cleans the whole text with `plain`. */
export const oneLine = (text: string): string => text.replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
