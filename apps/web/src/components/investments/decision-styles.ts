import { css } from '@finance-os/styled-system/css'

/** Shared typography of the decision surfaces on the Investments page. */

export const detailLabel = css({
  fontFamily: 'mono',
  fontSize: '10px',
  textTransform: 'uppercase',
  letterSpacing: '0.16em',
  color: 'muted.foreground',
})

export const sectionTitle = css({ textStyle: 'lg', fontWeight: 'semibold', color: 'foreground' })

export const subsectionTitle = css({ textStyle: 'md', fontWeight: 'semibold', color: 'foreground' })

export const mutedText = css({ textStyle: 'sm', color: 'muted.foreground', lineHeight: 'relaxed' })

export const bulletList = css({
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
