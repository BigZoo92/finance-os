/**
 * DomainSwitcher — desktop universe switcher next to the brand. Lists the hub and the four
 * domains; each row carries its own `data-domain`, so its tile shows that domain's accent.
 * The scope label says what a visitor gets (Démo or Public); the owner sees Privé.
 */
import { cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Popover, PopoverContent, PopoverTrigger } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { DOMAIN_LINKS, HUB_LINK } from '@/domains/nav'
import { DOMAIN_LIST, DOMAINS, type DomainId } from '@/domains/registry'
import { domainScopeLabel } from '@/domains/shared/domain-scope'
import { useAuthViewState } from '@/domains/shared/use-shell-state'
import { NavIconTile } from './nav-icon-tile'

const trigger = cva({
  base: {
    display: 'flex',
    h: '8',
    alignItems: 'center',
    gap: '2',
    rounded: 'control',
    px: '2',
    mx: '-2',
    textStyle: 'sm',
    fontWeight: 'medium',
    color: 'foreground',
    transitionProperty: 'colors',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    outlineStyle: 'none',
    _hover: { bg: 'accent/50' },
    _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  },
})

const row = cva({
  base: {
    display: 'flex',
    alignItems: 'center',
    gap: '3',
    rounded: 'control',
    borderWidth: '1px',
    px: '2.5',
    py: '2',
    transitionProperty: 'colors',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    outlineStyle: 'none',
    _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  },
  variants: {
    active: {
      true: { borderColor: 'foreground/16', bg: 'domain.accent/12' },
      false: { borderColor: 'transparent', _hover: { bg: 'accent/50' } },
    },
  },
})

export function DomainSwitcher({ domain }: { domain: DomainId | null }) {
  const [open, setOpen] = useState(false)
  const authViewState = useAuthViewState()
  const current = domain ? DOMAINS[domain].label : 'Univers'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={trigger()} aria-label={`Changer d’univers, actuel ${current}`}>
        <styled.span
          aria-hidden="true"
          w="2"
          h="2"
          rounded="2px"
          bg={domain ? 'domain.accent' : 'foreground/40'}
        />
        {current}
        <styled.span aria-hidden="true" fontSize="10px" lineHeight="none" color="foreground/45">
          {open ? '▴' : '▾'}
        </styled.span>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={18} w="340px" p="2">
        <styled.p textStyle="microLabel" color="muted.foreground" px="2.5" pt="1.5" pb="2">
          Univers
        </styled.p>
        <styled.nav aria-label="Univers" display="grid" gap="1">
          <Link
            to={HUB_LINK.to}
            onClick={() => setOpen(false)}
            className={row({ active: domain === null })}
            {...(domain === null ? { 'aria-current': 'page' as const } : {})}
          >
            <NavIconTile icon={HUB_LINK.icon} active={domain === null} />
            <RowText label={HUB_LINK.label} description={HUB_LINK.description} />
          </Link>
          {DOMAIN_LIST.map(definition => {
            const link = DOMAIN_LINKS[definition.id]
            const active = domain === definition.id
            return (
              <Link
                key={definition.id}
                to={link.to}
                data-domain={definition.id}
                onClick={() => setOpen(false)}
                className={row({ active })}
                {...(active ? { 'aria-current': 'page' as const } : {})}
              >
                <NavIconTile icon={link.icon} active />
                <RowText label={link.label} description={link.description} />
                <styled.span
                  ml="auto"
                  flexShrink="0"
                  textStyle="microLabel"
                  color="muted.foreground"
                >
                  {domainScopeLabel(definition, authViewState)}
                </styled.span>
              </Link>
            )
          })}
        </styled.nav>
      </PopoverContent>
    </Popover>
  )
}

function RowText({ label, description }: { label: string; description: string }) {
  return (
    <styled.span minW="0">
      <styled.span display="block" truncate textStyle="sm" fontWeight="medium" color="foreground">
        {label}
      </styled.span>
      <styled.span display="block" truncate textStyle="xs" color="muted.foreground">
        {description}
      </styled.span>
    </styled.span>
  )
}
