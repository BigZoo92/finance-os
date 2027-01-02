/**
 * DomainSwitcher — desktop universe switcher next to the brand: a quick list of the hub and
 * the four domains. Each row carries its own `data-domain`, so its tile shows that domain's
 * accent. A visitor sees each domain's scope (Démo or Public); the owner sees every domain
 * private, so the word would repeat four times and is left out.
 */
import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Popover, PopoverContent, PopoverTrigger } from '@finance-os/ui/components'
import { ChevronDownPixelIcon } from '@finance-os/ui/icons/pixel'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { DOMAIN_LINKS, HUB_LINK } from '@/domains/nav'
import { DOMAIN_LIST, DOMAINS, type DomainId } from '@/domains/registry'
import { domainScopeLabel } from '@/domains/shared/domain-scope'
import { useAuthViewState } from '@/domains/shared/use-shell-state'
import { navCaret, NavIconTile } from './nav-icon-tile'
import { EXACT_LINK } from './nav-items'

const trigger = css({
  display: 'flex',
  h: '9',
  alignItems: 'center',
  gap: '2',
  rounded: 'control',
  px: '2',
  mx: '-2',
  textStyle: 'sm',
  fontWeight: 'medium',
  color: 'foreground',
  transitionProperty: 'background-color',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  outlineStyle: 'none',
  _hover: { bg: 'accent/50' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
})

const row = cva({
  base: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    alignItems: 'center',
    columnGap: '3',
    minH: '12',
    rounded: 'control',
    borderWidth: '1px',
    px: '1.5',
    py: '1',
    transitionProperty: 'background-color, border-color, scale',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    outlineStyle: 'none',
    _active: { scale: '0.98' },
    _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  },
  variants: {
    active: {
      true: { borderColor: 'foreground/16', bg: 'domain.accent/12' },
      false: { borderColor: 'transparent', _hover: { bg: 'accent/50' } },
    },
  },
})

const rowLabel = css({ truncate: true, textStyle: 'sm', fontWeight: 'medium', color: 'foreground' })
const scopeLabel = css({ textStyle: 'microLabel', color: 'muted.foreground', pr: '1.5' })

export function DomainSwitcher({ domain }: { domain: DomainId | null }) {
  const [open, setOpen] = useState(false)
  const authViewState = useAuthViewState()
  const isOwner = authViewState === 'admin'
  const current = domain ? DOMAINS[domain].label : 'Univers'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={trigger} aria-label={`Changer d’univers, actuel ${current}`}>
        <styled.span
          aria-hidden="true"
          w="2"
          h="2"
          rounded="2px"
          bg={domain ? 'domain.accent' : 'foreground/40'}
        />
        {current}
        <ChevronDownPixelIcon size={12} className={navCaret} />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={18} w="280px" p="1.5">
        <styled.nav aria-label="Univers" display="grid" gap="0.5">
          <Link
            to={HUB_LINK.to}
            activeOptions={EXACT_LINK}
            onClick={() => setOpen(false)}
            className={row({ active: domain === null })}
            {...(domain === null ? { 'aria-current': 'page' as const } : {})}
          >
            <NavIconTile icon={HUB_LINK.icon} active={domain === null} />
            <span className={rowLabel}>{HUB_LINK.label}</span>
          </Link>
          {DOMAIN_LIST.map(definition => {
            const link = DOMAIN_LINKS[definition.id]
            const active = domain === definition.id
            return (
              <Link
                key={definition.id}
                to={link.to}
                activeOptions={EXACT_LINK}
                data-domain={definition.id}
                onClick={() => setOpen(false)}
                className={row({ active })}
                {...(active ? { 'aria-current': 'page' as const } : {})}
              >
                <NavIconTile icon={link.icon} active />
                <span className={rowLabel}>{link.label}</span>
                {isOwner ? null : (
                  <span className={scopeLabel}>{domainScopeLabel(definition, authViewState)}</span>
                )}
              </Link>
            )
          })}
        </styled.nav>
      </PopoverContent>
    </Popover>
  )
}
