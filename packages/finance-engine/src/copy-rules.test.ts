import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * DESIGN.md forbids the semicolon in user-facing copy. The engine writes the
 * French explanations the UI shows verbatim (tax reasoning, decision reasons,
 * model catalog notes), so a French-spaced semicolon (" ; ") in a source line
 * outside a comment is user copy breaking the rule. Code never spells it that
 * way under the formatter.
 */
const SOURCE_ROOT = import.meta.dir

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })

const isComment = (line: string) => /^\s*(\/\/|\/\*|\*)/.test(line)

describe('engine copy rules', () => {
  it('writes no semicolon in French explanation copy', () => {
    const offenders = sourceFiles(SOURCE_ROOT).flatMap(file =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          !isComment(line) && line.includes(' ; ')
            ? [`${relative(SOURCE_ROOT, file)}:${index + 1}`]
            : []
        )
    )
    expect(offenders).toEqual([])
  })
})
