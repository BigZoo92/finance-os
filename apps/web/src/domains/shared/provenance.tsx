import { cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'

/**
 * Provenance labels shared by every domain (contract v1 §3). Platform owns the visual
 * treatment; the props API of these components is stable for domains. Colors come from the
 * nearest `[data-domain]` accent. Fictive data reads as a dashed frame, published data as a
 * plain frame, owner data as an accent frame.
 */

export type Provenance = 'demo' | 'showcase' | 'public' | 'private'

const PROVENANCE_LABEL: Record<Provenance, string> = {
  demo: 'Données de démonstration',
  showcase: 'Données de démonstration',
  public: 'Données publiques',
  private: 'Données privées',
}

const pill = cva({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '1.5',
    px: '2',
    py: '0.5',
    rounded: 'tile',
    borderWidth: '1px',
    fontFamily: 'mono',
    fontSize: '11px',
    lineHeight: '1.4',
    letterSpacing: '0.02em',
    whiteSpace: 'nowrap',
  },
  variants: {
    tone: {
      fictive: {
        borderStyle: 'dashed',
        borderColor: 'domain.accent/55',
        bg: 'domain.accent/8',
        color: 'muted.foreground',
      },
      public: { borderColor: 'foreground/16', bg: 'surface.1', color: 'muted.foreground' },
      private: { borderColor: 'domain.accent/55', bg: 'surface.1', color: 'foreground' },
    },
  },
})

const TONE: Record<Provenance, 'fictive' | 'public' | 'private'> = {
  demo: 'fictive',
  showcase: 'fictive',
  public: 'public',
  private: 'private',
}

const Dot = styled('span', {
  base: { w: '1.5', h: '1.5', rounded: '1px', bg: 'domain.accent', flexShrink: 0 },
})

export function ProvenanceBadge({ provenance }: { provenance: Provenance }) {
  return (
    <span className={pill({ tone: TONE[provenance] })} data-provenance={provenance}>
      <Dot aria-hidden="true" />
      {PROVENANCE_LABEL[provenance]}
    </span>
  )
}

/**
 * Persistent demo marker. The shell renders it on Finance and Maison routes for a visitor
 * session (desktop navbar and mobile top bar, deep links included); domains do not add it.
 */
export function DemoModeBadge() {
  return (
    <span className={pill({ tone: 'fictive' })} role="status" data-demo-badge="">
      <Dot aria-hidden="true" />
      <styled.strong fontWeight="semibold" color="foreground">
        Mode démo
      </styled.strong>
      <span>Données fictives</span>
    </span>
  )
}

/** Owner view whose source is not configured: never falls back to fixtures. */
export function NotConfiguredState({ title, detail }: { title: string; detail?: string }) {
  return (
    <styled.div
      role="status"
      display="grid"
      gap="1.5"
      rounded="surface"
      borderWidth="1px"
      borderStyle="dashed"
      borderColor="foreground/16"
      bg="surface.1"
      p="5"
    >
      <styled.span
        display="inline-flex"
        alignItems="center"
        gap="1.5"
        textStyle="microLabel"
        color="muted.foreground"
      >
        <styled.span aria-hidden="true" w="1.5" h="1.5" rounded="1px" bg="foreground/30" />
        Non configuré
      </styled.span>
      <styled.strong fontWeight="semibold" color="foreground">
        {title}
      </styled.strong>
      {detail ? (
        <styled.p textStyle="sm" color="muted.foreground">
          {detail}
        </styled.p>
      ) : null}
    </styled.div>
  )
}
