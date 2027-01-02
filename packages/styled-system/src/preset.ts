import { definePreset } from '@pandacss/dev'

/**
 * Finance-OS — Command Pixel V1 design tokens.
 *
 * Canonical palette: Soft Orange Cream. Warm graphite / brown-black dark
 * foundations, cream text, signal orange as the signature accent. Financial
 * semantics (positive, warning, negative) are always separate from the brand
 * color; teal is a contained secondary support. Dark mode is canonical, light
 * mode is a native warm cream with ink graphite.
 *
 * Canonical values: .design/command-pixel-v1/tokens/design-tokens.json
 * Visual source of truth: DESIGN.md
 *
 * Every color is a semantic token with a `base` (light) and `_dark` value; the
 * `.dark` class on <html> selects the dark set (see apps/web/src/lib/theme.ts).
 */

const color = (light: string, dark: string) => ({ value: { base: light, _dark: dark } })

type DomainAccentRole = 'accent' | 'accentForeground' | 'accentMuted'
type ThemePair = readonly [light: string, dark: string]

/**
 * Domain accent palettes, light then dark. Finance is the base (no attribute); the other
 * domains resolve under `[data-domain=<id>]` (conditions below), so a nested
 * `data-domain` (a hub card, a portal) re-themes its subtree without React.
 */
export const DOMAIN_PALETTES = {
  // Soft Orange: Finance and the BigZoo-OS identity (accent = primary).
  finance: {
    accent: ['#de5e1e', '#f97a3c'],
    accentForeground: ['#1a1209', '#241c10'],
    accentMuted: ['#f3e3d0', '#3a2f22'],
  },
  // Jade and sage: Maison.
  home: {
    accent: ['#1d7558', '#4fc49b'],
    accentForeground: ['#f4fbf6', '#0e1f18'],
    accentMuted: ['#e1eee5', '#203a30'],
  },
  // Observatory starlight blue: RIFT//OS.
  rift: {
    accent: ['#3d55d6', '#8ea4ff'],
    accentForeground: ['#f5f7ff', '#0f1430'],
    accentMuted: ['#e4e7f7', '#272c48'],
  },
  // Brass on obsidian and ivory: CHESS LAB.
  chess: {
    accent: ['#7d6024', '#d8b770'],
    accentForeground: ['#fffaf0', '#1a160e'],
    accentMuted: ['#efe6cf', '#3a3222'],
  },
} as const satisfies Record<string, Record<DomainAccentRole, ThemePair>>

// Each domain needs a light and a dark condition: a combined `_domainHome: { _dark }` makes
// Panda emit `[data-domain=home].dark` (same element), while `.dark` sits on <html> and
// `data-domain` on a descendant.
const domainColor = (palettes: typeof DOMAIN_PALETTES, role: DomainAccentRole) => ({
  value: {
    base: palettes.finance[role][0],
    _dark: palettes.finance[role][1],
    _domainFinance: palettes.finance[role][0],
    _domainFinanceDark: palettes.finance[role][1],
    _domainHome: palettes.home[role][0],
    _domainHomeDark: palettes.home[role][1],
    _domainRift: palettes.rift[role][0],
    _domainRiftDark: palettes.rift[role][1],
    _domainChess: palettes.chess[role][0],
    _domainChessDark: palettes.chess[role][1],
  },
})

export const financeOsPreset = definePreset({
  name: '@finance-os/panda-preset',
  // Domain scopes (BigZoo-OS). Usable as `_domainRift` in styles and in semantic tokens.
  conditions: {
    domainFinance: '[data-domain=finance] &',
    domainHome: '[data-domain=home] &',
    domainRift: '[data-domain=rift] &',
    domainChess: '[data-domain=chess] &',
    domainFinanceDark: '.dark [data-domain=finance] &',
    domainHomeDark: '.dark [data-domain=home] &',
    domainRiftDark: '.dark [data-domain=rift] &',
    domainChessDark: '.dark [data-domain=chess] &',
  },
  theme: {
    extend: {
      tokens: {
        fonts: {
          sans: {
            value: '"Geist Variable", "Geist", ui-sans-serif, system-ui, -apple-system, sans-serif',
          },
          mono: {
            value: '"Geist Mono Variable", "Geist Mono", ui-monospace, "SFMono-Regular", monospace',
          },
          pixel: { value: '"Geist Pixel", "Geist Mono Variable", ui-monospace, monospace' },
        },
        // Restrained radius ladder: tile 6, icon tile 7, control 8, dropdown 10,
        // surface 12, frame 14. 14px is the maximum for standard product surfaces.
        radii: {
          sm: { value: '6px' },
          md: { value: '8px' },
          lg: { value: '12px' },
          xl: { value: '14px' },
          '2xl': { value: '14px' },
          '3xl': { value: '14px' },
          tile: { value: '6px' },
          iconTile: { value: '7px' },
          control: { value: '8px' },
          dropdown: { value: '10px' },
          surface: { value: '12px' },
          frame: { value: '14px' },
        },
        // Tailwind 4 `text-*` line heights as unitless ratios. They stay CSS variables
        // on purpose: the minifier folds a bare `calc(1 / 0.75)` into 1.33333, which
        // makes a 12px line box 15.98px tall instead of 16px and shifts every screen.
        lineHeights: {
          xs: { value: 'calc(1 / 0.75)' },
          sm: { value: 'calc(1.25 / 0.875)' },
          md: { value: 'calc(1.5 / 1)' },
          lg: { value: 'calc(1.75 / 1.125)' },
          xl: { value: 'calc(1.75 / 1.25)' },
          '2xl': { value: 'calc(2 / 1.5)' },
          '3xl': { value: 'calc(2.25 / 1.875)' },
          '4xl': { value: 'calc(2.5 / 2.25)' },
        },
        easings: {
          outExpo: { value: 'cubic-bezier(0.16, 1, 0.3, 1)' },
          outQuart: { value: 'cubic-bezier(0.25, 1, 0.5, 1)' },
          inOutQuart: { value: 'cubic-bezier(0.76, 0, 0.24, 1)' },
        },
        // Motion roles (DESIGN.md Motion): fast = hover and press feedback, normal = state
        // changes and small overlays entering, enter = sheets and drawers entering. Exits use the
        // next shorter role so leaving is always quicker than arriving.
        durations: {
          fast: { value: '120ms' },
          normal: { value: '180ms' },
          enter: { value: '280ms' },
          // Signature areas only (DESIGN.md: Login, Mémoire, Radar, the Chess and Rift stories).
          signature: { value: '420ms' },
        },
        // Restrained neutral shadows, no brand glow.
        shadows: {
          xs: { value: '0 1px 2px oklch(0 0 0 / 6%)' },
          sm: { value: '0 1px 3px oklch(0 0 0 / 10%), 0 1px 2px oklch(0 0 0 / 5%)' },
          md: { value: '0 4px 10px oklch(0 0 0 / 8%), 0 2px 4px oklch(0 0 0 / 4%)' },
          lg: { value: '0 12px 28px oklch(0 0 0 / 10%), 0 4px 8px oklch(0 0 0 / 4%)' },
          xl: { value: '0 24px 48px oklch(0 0 0 / 14%), 0 8px 16px oklch(0 0 0 / 6%)' },
          // Elevation semantics: base surface, raised control, floating popover, overlay.
          surface: { value: '0 1px 3px oklch(0 0 0 / 10%), 0 1px 2px oklch(0 0 0 / 5%)' },
          raised: { value: '0 4px 10px oklch(0 0 0 / 8%), 0 2px 4px oklch(0 0 0 / 4%)' },
          floating: { value: '0 12px 28px oklch(0 0 0 / 10%), 0 4px 8px oklch(0 0 0 / 4%)' },
          overlay: { value: '0 24px 48px oklch(0 0 0 / 14%), 0 8px 16px oklch(0 0 0 / 6%)' },
        },
        zIndex: {
          navbar: { value: 30 },
          mobileNav: { value: 30 },
          dropdown: { value: 40 },
          drawer: { value: 60 },
          modal: { value: 70 },
          // Floating layers (select menus, popovers, tooltips) open from inside drawers and
          // modals, so they stack above them; below 70 a select inside a dialog opened behind it.
          popover: { value: 75 },
          toast: { value: 80 },
        },
      },
      semanticTokens: {
        colors: {
          background: color('#f5efe3', '#242019'),
          foreground: color('#221e17', '#f6f1e6'),
          card: { DEFAULT: color('#fcfaf4', '#2c2720'), foreground: color('#221e17', '#f6f1e6') },
          popover: {
            DEFAULT: color('#ffffff', '#302b23'),
            foreground: color('#221e17', '#f6f1e6'),
          },
          // Surface depth: canvas, surface, raised / floating, high.
          surface: {
            0: color('#f5efe3', '#242019'),
            1: color('#fcfaf4', '#2c2720'),
            2: color('#ffffff', '#302b23'),
            3: color('#ffffff', '#363026'),
          },
          // Primary: signal orange.
          primary: {
            DEFAULT: color('#de5e1e', '#f97a3c'),
            foreground: color('#fff9f0', '#241c10'),
          },
          secondary: {
            DEFAULT: color('#ede5d1', '#363026'),
            foreground: color('#221e17', '#f6f1e6'),
          },
          muted: { DEFAULT: color('#ece4d2', '#322c24'), foreground: color('#5e5748', '#a89e8b') },
          // Brand-adjacent hover surface.
          accent: { DEFAULT: color('#f3e3d0', '#3a2f22'), foreground: color('#3a2a1a', '#f6f1e6') },
          // Coral, genuine error states only.
          destructive: {
            DEFAULT: color('#b23e2c', '#e8775f'),
            foreground: color('#fbf5ec', '#241512'),
          },
          // Contour lines at ~16%.
          border: color('#221e1729', '#f6f1e629'),
          input: color('#221e1738', '#f6f1e638'),
          ring: color('#de5e1e', '#f97a3c'),
          // Financial semantics: never the brand color.
          // CVD-safe pair (DESIGN.md Financial semantics): gains lean blue-green, losses stay
          // brick red, so deuteranopia still separates them (delta E 14.8 light, 12.8 dark) and
          // both pass WCAG AA as text on canvas and cards.
          positive: color('#00778a', '#36a6b8'),
          negative: color('#b23e2c', '#e8775f'),
          warning: color('#a97614', '#d9a441'),
          // BigZoo-OS domain accent (contract v1, DESIGN.md Domains). The base values are
          // Finance's, so unthemed surfaces (hub, login) keep the Soft Orange identity; the
          // shell's `[data-domain]` attribute swaps them through CSS variables only. Accent is
          // for indicators and fills (3:1 UI contrast), text stays `foreground`; the pairs are
          // checked in packages/ui/src/lib/domain-contrast.test.ts.
          domain: {
            accent: domainColor(DOMAIN_PALETTES, 'accent'),
            accentForeground: domainColor(DOMAIN_PALETTES, 'accentForeground'),
            accentMuted: domainColor(DOMAIN_PALETTES, 'accentMuted'),
          },
          // Canonical support accents.
          teal: color('#3e8578', '#6fb5aa'),
          warmAccent: color('#9c8557', '#dccba6'),
          ai: color('#6c5bd4', '#9b8ce8'),
          // Chart palette: orange, teal, warm accent, green, amber, coral, AI violet (rare).
          chart: {
            1: color('#de5e1e', '#f97a3c'),
            2: color('#3e8578', '#6fb5aa'),
            3: color('#9c8557', '#dccba6'),
            4: color('#1c8a52', '#4cbb82'),
            5: color('#a97614', '#d9a441'),
            6: color('#b23e2c', '#e0685a'),
            7: color('#6c5bd4', '#9b8ce8'),
          },
          // Login uses a deeper signature canvas than the application shell.
          login: {
            canvas: {
              center: color('#fcf7eb', '#1e1810'),
              mid: color('#f5efe3', '#141109'),
              edge: color('#eae0cc', '#0e0b07'),
            },
            panel: color('#f7f0e4', '#26211a'),
            field: color('#eee4d3', '#1c1710'),
          },
          // Radar immersive canvas: the only full-frame signature wash outside Mémoire.
          radar: {
            canvas: {
              center: color('#fcf7eb', '#211b12'),
              mid: color('#f5efe3', '#17130e'),
              edge: color('#ede4d2', '#110e09'),
            },
          },
        },
      },
      // Text styles pair size and line height exactly like the Tailwind `text-*`
      // utilities they replace (unitless ratios through the lineHeights tokens, so
      // nested elements with another font size inherit a scaled line box).
      textStyles: {
        xs: { value: { fontSize: '0.75rem', lineHeight: '{lineHeights.xs}' } },
        sm: { value: { fontSize: '0.875rem', lineHeight: '{lineHeights.sm}' } },
        md: { value: { fontSize: '1rem', lineHeight: '{lineHeights.md}' } },
        lg: { value: { fontSize: '1.125rem', lineHeight: '{lineHeights.lg}' } },
        xl: { value: { fontSize: '1.25rem', lineHeight: '{lineHeights.xl}' } },
        '2xl': { value: { fontSize: '1.5rem', lineHeight: '{lineHeights.2xl}' } },
        '3xl': { value: { fontSize: '1.875rem', lineHeight: '{lineHeights.3xl}' } },
        '4xl': { value: { fontSize: '2.25rem', lineHeight: '{lineHeights.4xl}' } },
        '5xl': { value: { fontSize: '3rem', lineHeight: '1' } },
        '6xl': { value: { fontSize: '3.75rem', lineHeight: '1' } },
        // Monetary amounts: mono, tabular, slashed zero.
        financial: {
          value: {
            fontFamily: 'mono',
            fontFeatureSettings: '"tnum", "zero", "ss01"',
            letterSpacing: '-0.01em',
          },
        },
        // Command Pixel labels (DESIGN.md Typography): one definition instead of copies that
        // drifted between 9 and 11 px and 0.12 to 0.19em. eyebrow names a section; microLabel names
        // a field, a detail or a small group.
        eyebrow: {
          value: {
            fontFamily: 'mono',
            fontSize: '11px',
            lineHeight: '1.4',
            textTransform: 'uppercase',
            letterSpacing: '0.16em',
          },
        },
        microLabel: {
          value: {
            fontFamily: 'mono',
            fontSize: '10px',
            lineHeight: '1.4',
            textTransform: 'uppercase',
            letterSpacing: '0.14em',
          },
        },
        // Tabular numerics in sans, for dashboards.
        tnum: { value: { fontFeatureSettings: '"tnum", "zero"' } },
      },
      keyframes: {
        shimmer: {
          from: { backgroundPosition: '-200% 0' },
          to: { backgroundPosition: '200% 0' },
        },
        // Overlay motion (former tw-animate-css classes).
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
        // Cockpit headline: a changed digit rises into its slot.
        digitRoll: {
          from: { opacity: '0', transform: 'translateY(0.45em)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        fadeOut: { from: { opacity: '1' }, to: { opacity: '0' } },
        scaleIn: {
          from: { opacity: '0', transform: 'scale(0.95)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        scaleOut: {
          from: { opacity: '1', transform: 'scale(1)' },
          to: { opacity: '0', transform: 'scale(0.95)' },
        },
        slideInFromBottom: {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
        slideOutToBottom: {
          from: { transform: 'translateY(0)' },
          to: { transform: 'translateY(100%)' },
        },
        slideInFromRight: {
          from: { transform: 'translateX(100%)' },
          to: { transform: 'translateX(0)' },
        },
        slideOutToRight: {
          from: { transform: 'translateX(0)' },
          to: { transform: 'translateX(100%)' },
        },
        // Popover / tooltip side offsets (0.5rem nudge with fade).
        nudgeFromTop: {
          from: { opacity: '0', transform: 'translateY(-0.5rem)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        nudgeFromBottom: {
          from: { opacity: '0', transform: 'translateY(0.5rem)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        nudgeFromLeft: {
          from: { opacity: '0', transform: 'translateX(-0.5rem)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        nudgeFromRight: {
          from: { opacity: '0', transform: 'translateX(0.5rem)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        loginReveal: {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        loginActivity: {
          '0%, 100%': { opacity: '0.28', transform: 'scaleY(0.7)' },
          '50%': { opacity: '1', transform: 'scaleY(1)' },
        },
      },
    },
  },
})

export default financeOsPreset
