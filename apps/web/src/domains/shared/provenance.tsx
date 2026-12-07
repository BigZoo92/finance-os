import { styled } from '@finance-os/styled-system/jsx'

/**
 * Provenance labels shared by every domain (contract v1 §3). Platform owns the
 * final visual treatment; the API of these components is stable for domains.
 */

export type Provenance = 'demo' | 'showcase' | 'public' | 'private'

const PROVENANCE_LABEL: Record<Provenance, string> = {
  demo: 'Données de démonstration',
  showcase: 'Données de démonstration',
  public: 'Données publiques',
  private: 'Données privées',
}

const Pill = styled('span', {
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '1.5',
    px: '2',
    py: '0.5',
    borderRadius: 'full',
    borderWidth: '1px',
    borderColor: 'border',
    bg: 'surface.1',
    color: 'muted.foreground',
    fontFamily: 'mono',
    fontSize: 'xs',
    lineHeight: '1.4',
    whiteSpace: 'nowrap',
  },
})

const Dot = styled('span', {
  base: { w: '1.5', h: '1.5', borderRadius: 'full', bg: 'domain.accent', flexShrink: 0 },
})

export function ProvenanceBadge({ provenance }: { provenance: Provenance }) {
  return (
    <Pill data-provenance={provenance}>
      <Dot aria-hidden="true" />
      {PROVENANCE_LABEL[provenance]}
    </Pill>
  )
}

/** Persistent demo marker for Finance and Home demo routes. */
export function DemoModeBadge() {
  return (
    <Pill role="status" data-demo-badge="">
      <Dot aria-hidden="true" />
      <styled.strong fontWeight="semibold" color="foreground">
        Mode démo
      </styled.strong>
      <span>Données fictives</span>
    </Pill>
  )
}

/** Owner view whose source is not configured: never falls back to fixtures. */
export function NotConfiguredState({ title, detail }: { title: string; detail?: string }) {
  return (
    <styled.div
      role="status"
      borderWidth="1px"
      borderStyle="dashed"
      borderColor="border"
      borderRadius="lg"
      p="5"
      display="grid"
      gap="1"
    >
      <styled.span fontFamily="mono" fontSize="xs" color="muted.foreground">
        Non configuré
      </styled.span>
      <styled.strong fontWeight="semibold">{title}</styled.strong>
      {detail ? (
        <styled.p fontSize="sm" color="muted.foreground">
          {detail}
        </styled.p>
      ) : null}
    </styled.div>
  )
}
