/**
 * Minimal opening naming: Chess.com `ECOUrl`/`Opening` tags when present, else the
 * longest matching prefix of a small hand-written table (French names). Anything
 * else is "Ouverture non répertoriée"; the position-key graph still works.
 */

interface BookEntry {
  readonly moves: readonly string[]
  readonly name: string
  readonly family: string
}

const BOOK: readonly BookEntry[] = [
  { moves: ['e2e4', 'e7e5'], name: 'Partie ouverte', family: 'e4 e5' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'], name: 'Partie italienne', family: 'e4 e5' },
  { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'], name: 'Partie espagnole', family: 'e4 e5' },
  { moves: ['e2e4', 'c7c5'], name: 'Défense sicilienne', family: 'Sicilienne' },
  {
    moves: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4'],
    name: 'Sicilienne ouverte',
    family: 'Sicilienne',
  },
  { moves: ['e2e4', 'c7c6'], name: 'Défense Caro-Kann', family: 'Caro-Kann' },
  { moves: ['e2e4', 'e7e6'], name: 'Défense française', family: 'Française' },
  { moves: ['e2e4', 'd7d5'], name: 'Défense scandinave', family: 'Scandinave' },
  { moves: ['d2d4', 'd7d5'], name: 'Partie du pion dame', family: 'd4 d5' },
  { moves: ['d2d4', 'd7d5', 'c2c4'], name: 'Gambit dame', family: 'd4 d5' },
  { moves: ['d2d4', 'd7d5', 'c2c4', 'e7e6'], name: 'Gambit dame refusé', family: 'd4 d5' },
  { moves: ['d2d4', 'd7d5', 'c1f4'], name: 'Système de Londres', family: 'd4 d5' },
  { moves: ['d2d4', 'g8f6'], name: 'Défense indienne', family: 'Indiennes' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'g7g6'], name: 'Défense est-indienne', family: 'Indiennes' },
  { moves: ['d2d4', 'g8f6', 'c2c4', 'e7e6'], name: 'Défense indienne dame', family: 'Indiennes' },
  { moves: ['c2c4'], name: 'Partie anglaise', family: 'Anglaise' },
  { moves: ['g1f3'], name: 'Ouverture Réti', family: 'Réti' },
]

/** French family of the names Chess.com uses, by their first words. */
const TAGGED_FAMILIES: readonly (readonly [prefix: string, family: string])[] = [
  ['Alapin Sicilian', 'Sicilienne'],
  ['Alekhines Defense', 'Alekhine'],
  ['Benko Gambit', 'Gambit Benko'],
  ['Benoni Defense', 'Benoni'],
  ['Birds Opening', 'Bird'],
  ['Bishops Opening', 'Partie du fou'],
  ['Blackmar Diemer', 'Blackmar-Diemer'],
  ['Caro Kann', 'Caro-Kann'],
  ['Catalan', 'Catalane'],
  ['Center Game', 'Partie du centre'],
  ['Closed Sicilian', 'Sicilienne'],
  ['Colle System', 'Colle'],
  ['Dutch Defense', 'Hollandaise'],
  ['English Opening', 'Anglaise'],
  ['Englund Gambit', 'Gambit Englund'],
  ['Four Knights', 'Quatre cavaliers'],
  ['French Defense', 'Française'],
  ['Giuoco Piano', 'Italienne'],
  ['Grunfeld Defense', 'Grünfeld'],
  ['Indian Game', 'Indiennes'],
  ['Italian Game', 'Italienne'],
  ['Kings Gambit', 'Gambit roi'],
  ['Kings Indian Attack', 'Attaque est-indienne'],
  ['Kings Indian', 'Est-indienne'],
  ['Kings Pawn', 'Pion roi'],
  ['London System', 'Londres'],
  ['Modern Defense', 'Moderne'],
  ['Nimzo Indian', 'Nimzo-indienne'],
  ['Nimzowitsch Defense', 'Nimzowitsch'],
  ['Nimzowitsch Larsen', 'Larsen'],
  ['Old Benoni', 'Benoni'],
  ['Old Indian', 'Indiennes'],
  ['Owens Defense', 'Owen'],
  ['Petrovs Defense', 'Petrov'],
  ['Philidor Defense', 'Philidor'],
  ['Pirc Defense', 'Pirc'],
  ['Polish Opening', 'Polonaise'],
  ['Ponziani', 'Ponziani'],
  ['Queens Gambit', 'Gambit dame'],
  ['Queens Indian', 'Ouest-indienne'],
  ['Queens Pawn', 'Pion dame'],
  ['Reti Opening', 'Réti'],
  ['Ruy Lopez', 'Espagnole'],
  ['Scandinavian Defense', 'Scandinave'],
  ['Scotch Game', 'Écossaise'],
  ['Semi Slav', 'Slave'],
  ['Sicilian Defense', 'Sicilienne'],
  ['Slav Defense', 'Slave'],
  ['Three Knights', 'Trois cavaliers'],
  ['Trompowsky', 'Trompowsky'],
  ['Van Geet', 'Van Geet'],
  ['Van t Kruijs', 'Van ’t Kruijs'],
  ['Vienna Game', 'Viennoise'],
]

const taggedFamily = (name: string) =>
  TAGGED_FAMILIES.find(([prefix]) => name.startsWith(prefix))?.[1] ??
  name.split(' ').slice(0, 2).join(' ')

/** `Caro-Kann-Defense...3.d3-dxe4` gives `Caro Kann Defense`: the moves are cut. */
const fromEcoUrl = (url: string): string | null => {
  const slug = url.split('/').at(-1) ?? ''
  const name = (slug.split(/\.{3}|-\d/)[0] ?? '')
    .replaceAll('-', ' ')
    .replace(/ with$/, '')
    .trim()
  return name === '' || name === 'Undefined' ? null : name
}

export const identifyOpening = (
  ucis: readonly string[],
  tags: Readonly<Record<string, string>>
): { readonly name: string; readonly family: string; readonly key: string } => {
  let best: BookEntry | null = null
  for (const entry of BOOK) {
    if (entry.moves.length > ucis.length) continue
    if (entry.moves.every((move, index) => ucis[index] === move)) {
      if (!best || entry.moves.length > best.moves.length) best = entry
    }
  }
  const tagged = tags.Opening ?? (tags.ECOUrl ? fromEcoUrl(tags.ECOUrl) : null)
  const key = ucis.slice(0, 6).join(' ')
  if (tagged) return { name: tagged, family: taggedFamily(tagged), key }
  if (best) return { name: best.name, family: best.family, key }
  return { name: 'Ouverture non répertoriée', family: 'Autres', key }
}
