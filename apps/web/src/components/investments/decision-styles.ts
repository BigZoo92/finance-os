import { css } from '@finance-os/styled-system/css'

/** Shared typography of the decision surfaces on the Investments page. */

export const detailLabel = css({
  textStyle: 'microLabel',
  color: 'muted.foreground',
})

export const sectionTitle = css({ textStyle: 'lg', fontWeight: 'semibold', color: 'foreground' })

export const subsectionTitle = css({ textStyle: 'md', fontWeight: 'semibold', color: 'foreground' })

export const mutedText = css({ textStyle: 'sm', color: 'muted.foreground', lineHeight: 'relaxed' })

export const bulletList = css({
  // Readable measure: report bullets ran to about 150 characters per line on desktop.
  maxW: '72ch',
  textWrap: 'pretty',
  mt: '1.5',
  spaceY: '1.5',
  listStyleType: 'disc',
  pl: '4',
  lineHeight: 'relaxed',
  color: 'foreground',
  '& li::marker': { color: 'muted.foreground' },
})

// A rule between rows, none around the list.
export const dividedList = css({
  '& > :not(:last-child)': { borderBottomWidth: '1px', borderColor: 'border/70' },
})

/** Dense numeric table: labels left, figures right, thin rules between rows. */
export const dataTable = css({
  w: 'full',
  minW: '18rem',
  textStyle: 'sm',
  '& th, & td': { py: '2.5', pr: '3', textAlign: 'right', whiteSpace: 'nowrap' },
  '& th:first-child, & td:first-child': { textAlign: 'left', whiteSpace: 'normal' },
  '& thead th': {
    fontFamily: 'mono',
    fontSize: '10px',
    fontWeight: 'normal',
    textTransform: 'uppercase',
    letterSpacing: '0.12em',
    color: 'muted.foreground',
    borderBottomWidth: '1px',
    borderColor: 'border',
  },
  '& tbody tr:not(:last-child)': { borderBottomWidth: '1px', borderColor: 'border/70' },
})
