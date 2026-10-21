/**
 * Minimal RFC 4180 reader for ECB payloads and manual imports: quoted fields
 * (with embedded commas, quotes and line breaks), CRLF or LF line ends, a
 * header row, a configurable delimiter. Returns rows as arrays; the caller
 * maps columns by header name.
 */
export const parseCsv = (text: string, delimiter: ',' | ';' | '\t' = ','): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(field)
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** True when a text payload is an HTML page (maintenance, bot challenge) rather than data. */
export const looksLikeHtml = (text: string) => /^\s*<(?:!doctype|html|head|body)/i.test(text)
