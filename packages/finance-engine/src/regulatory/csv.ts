/**
 * RFC 4180 reader for the register exports: quoted fields holding delimiters,
 * doubled quotes and line breaks, CRLF or LF line ends, a leading byte-order
 * mark. Two real-world defects are tolerated: a quote inside an unquoted field
 * is literal, and characters following a closing quote stay in the field.
 * An unterminated quoted field means a truncated file and is reported.
 */
export type CsvParseResult = { rows: string[][]; unterminatedQuote: boolean }

export const parseCsv = (text: string, delimiter: ',' | ';'): CsvParseResult => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let fieldStart = true
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0

  const endField = () => {
    row.push(field)
    field = ''
    fieldStart = true
  }

  for (; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (quoted) {
      if (char !== '"') {
        field += char
      } else if (text.charAt(index + 1) === '"') {
        field += '"'
        index += 1
      } else {
        quoted = false
      }
      continue
    }
    if (char === '"' && fieldStart) {
      quoted = true
      fieldStart = false
    } else if (char === delimiter) {
      endField()
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text.charAt(index + 1) === '\n') {
        index += 1
      }
      endField()
      rows.push(row)
      row = []
    } else {
      field += char
      fieldStart = false
    }
  }
  if (!fieldStart || row.length > 0) {
    endField()
    rows.push(row)
  }

  // Blank lines (a lone empty field) carry no record.
  return {
    rows: rows.filter(cells => !(cells.length === 1 && cells[0] === '')),
    unterminatedQuote: quoted,
  }
}
