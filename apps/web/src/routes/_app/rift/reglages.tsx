import { RIOT_PLATFORMS } from '@finance-os/rift/contracts'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import {
  type OwnerSettings,
  ownerMutations,
  ownerSettingsQuery,
  riftKeys,
} from '@/domains/rift/api'
import type { RiftOverview } from '@/domains/rift/api'
import {
  Disclaimer,
  eyebrow,
  Guarded,
  Method,
  mono,
  Section,
  pageTitle,
} from '@/domains/rift/components/primitives'
import { fmtDayTime, fmtPct } from '@/domains/rift/format'
import { NotConfiguredState } from '@/domains/shared/provenance'
import { authMeQueryOptions } from '@/features/auth-query-options'
import { apiFetch } from '@/lib/api'

const control = css({ minH: '11' })

export const Route = createFileRoute('/_app/rift/reglages')({
  staticData: { domain: 'rift' },
  component: SettingsPage,
})

function SettingsPage() {
  const auth = useQuery(authMeQueryOptions())
  const isOwner = auth.data?.mode === 'admin'
  const settings = useQuery(ownerSettingsQuery(isOwner))
  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>Collecte et publication</h1>
      </styled.header>
      {!isOwner ? (
        <Disclaimer>
          Réservé au propriétaire. Les visiteurs voient la vitrine ou les données publiées.
        </Disclaimer>
      ) : settings.isError ? (
        <NotConfiguredState
          title="Stockage RIFT//OS indisponible"
          detail="Migrations RIFT//OS et ingest non appliquées, ou base indisponible."
        />
      ) : settings.data ? (
        <OwnerSettingsView settings={settings.data} />
      ) : (
        <styled.p role="status" textStyle="sm" color="muted.foreground">
          Chargement des réglages
        </styled.p>
      )}
    </>
  )
}

function OwnerSettingsView({ settings }: { settings: OwnerSettings }) {
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: riftKeys.all })
  const target = useMutation({ ...ownerMutations.target(), onSuccess: refresh })
  const publication = useMutation({ ...ownerMutations.publication(), onSuccess: refresh })
  const duo = useMutation({ ...ownerMutations.duoConsent(), onSuccess: refresh })
  const [gameName, setGameName] = useState(settings.target?.gameName ?? '')
  const [tagLine, setTagLine] = useState(settings.target?.tagLine ?? '')
  const [platform, setPlatform] = useState(settings.target?.platform || 'EUW1')
  const [enabled, setEnabled] = useState(settings.target?.enabled ?? false)
  const preview = useQuery({
    queryKey: riftKeys.ownerPreview(),
    queryFn: () =>
      apiFetch<{ available: boolean; overview: RiftOverview | null }>(
        '/rift/owner/publication/preview'
      ),
    staleTime: 0,
  })
  const [duoName, setDuoName] = useState('')
  const [duoTag, setDuoTag] = useState('')
  const [duoLabel, setDuoLabel] = useState('')
  const [duoConfirmed, setDuoConfirmed] = useState(false)

  return (
    <>
      <Section id="rift-target" title="Compte suivi">
        {!settings.target ? (
          <NotConfiguredState
            title="Aucun compte suivi"
            detail="Renseignez votre Riot ID pour que le collecteur commence."
          />
        ) : null}
        <styled.form
          display="flex"
          flexWrap="wrap"
          gap="3"
          alignItems="end"
          onSubmit={event => {
            event.preventDefault()
            target.mutate({ gameName, tagLine, platform, enabled })
          }}
        >
          <styled.label display="grid" gap="1" textStyle="xs">
            Nom de jeu
            <input
              className={control}
              required
              minLength={3}
              maxLength={16}
              value={gameName}
              onChange={event => setGameName(event.target.value)}
              autoComplete="off"
            />
          </styled.label>
          <styled.label display="grid" gap="1" textStyle="xs">
            Tag
            <input
              className={control}
              required
              minLength={3}
              maxLength={5}
              value={tagLine}
              onChange={event => setTagLine(event.target.value)}
              autoComplete="off"
            />
          </styled.label>
          <styled.label display="grid" gap="1" textStyle="xs">
            Serveur
            <select
              className={control}
              value={platform}
              onChange={event => setPlatform(event.target.value)}
            >
              {RIOT_PLATFORMS.map(item => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </styled.label>
          <styled.label display="flex" gap="2" alignItems="center" textStyle="sm" minH="11">
            <input
              type="checkbox"
              checked={enabled}
              onChange={event => setEnabled(event.target.checked)}
            />
            Collecte activée
          </styled.label>
          <Button
            type="submit"
            size="sm"
            className={control}
            variant="accent"
            disabled={target.isPending}
          >
            Enregistrer
          </Button>
          <styled.span
            role="status"
            textStyle="xs"
            color={target.isError ? 'negative' : 'muted.foreground'}
          >
            {target.isSuccess ? 'Enregistré' : target.isError ? 'Refusé, vérifiez le Riot ID' : ''}
          </styled.span>
        </styled.form>
        {settings.target ? (
          <styled.p textStyle="xs" color="muted.foreground" className={mono}>
            {settings.target.resolved ? 'Compte résolu' : 'En attente de résolution'}, mis à jour le{' '}
            {fmtDayTime(settings.target.updatedAt)}
          </styled.p>
        ) : null}
        <Method label="Clé Riot">
          <p>
            Une clé de développement ou personnelle Riot ne peut pas alimenter une expérience
            publique. La publication de données réelles attend une clé de production.
          </p>
        </Method>
      </Section>

      <Section id="rift-publication" title="Publication">
        <styled.div display="flex" gap="3" alignItems="center" flexWrap="wrap">
          <styled.p textStyle="sm">
            {settings.publicationEnabled
              ? `Publiée depuis le ${fmtDayTime(settings.publishedAt)}`
              : 'Les visiteurs voient la vitrine synthétique.'}
          </styled.p>
          <Button
            type="button"
            size="sm"
            className={control}
            variant={settings.publicationEnabled ? 'outline' : 'default'}
            disabled={
              publication.isPending || (!settings.publicationEnabled && !preview.data?.available)
            }
            onClick={() => publication.mutate(!settings.publicationEnabled)}
          >
            {settings.publicationEnabled ? 'Retirer la publication' : 'Publier mes données'}
          </Button>
        </styled.div>
        <styled.div
          display="grid"
          gap="2"
          borderWidth="1px"
          borderColor="border/60"
          rounded="surface"
          p="4"
        >
          <span className={eyebrow}>Aperçu public</span>
          {preview.data?.available && preview.data.overview ? (
            <>
              <styled.p textStyle="sm" className={mono}>
                {preview.data.overview.profile.displayName}, {preview.data.overview.summary.games}{' '}
                parties,{' '}
                <Guarded n={preview.data.overview.summary.games}>
                  {fmtPct(preview.data.overview.summary.winRate)} de victoires
                </Guarded>
              </styled.p>
              <Method label="Champs publiés">
                <p>
                  Publiés : profil, rang officiel, parties et analyses. Jamais : notes, préférences,
                  réglages, identités des autres joueurs.
                </p>
              </Method>
            </>
          ) : (
            <styled.p textStyle="sm" color="muted.foreground">
              Aucune donnée collectée à publier pour l’instant.
            </styled.p>
          )}
        </styled.div>
      </Section>

      <Section id="rift-duo" title="Consentements duo">
        <styled.ul display="grid" gap="1" textStyle="sm">
          {settings.duoConsents.length === 0 ? <li>Aucun consentement enregistré.</li> : null}
          {settings.duoConsents.map(consent => (
            <li key={consent.id}>
              {consent.label} ({consent.gameName}#{consent.tagLine}), accord du{' '}
              {fmtDayTime(consent.consentRecordedAt)},{' '}
              {consent.resolved ? 'identifié' : 'en attente d’une partie commune'}
            </li>
          ))}
        </styled.ul>
        <styled.form
          display="flex"
          flexWrap="wrap"
          gap="3"
          alignItems="end"
          onSubmit={event => {
            event.preventDefault()
            if (duoConfirmed)
              duo.mutate({
                gameName: duoName,
                tagLine: duoTag,
                label: duoLabel,
                consentRecordedAt: new Date().toISOString(),
              })
          }}
        >
          <styled.label display="grid" gap="1" textStyle="xs">
            Nom de jeu du partenaire
            <input
              className={control}
              required
              minLength={3}
              maxLength={16}
              value={duoName}
              onChange={event => setDuoName(event.target.value)}
            />
          </styled.label>
          <styled.label display="grid" gap="1" textStyle="xs">
            Tag
            <input
              className={control}
              required
              minLength={3}
              maxLength={5}
              value={duoTag}
              onChange={event => setDuoTag(event.target.value)}
            />
          </styled.label>
          <styled.label display="grid" gap="1" textStyle="xs">
            Libellé affiché
            <input
              className={control}
              required
              maxLength={40}
              value={duoLabel}
              onChange={event => setDuoLabel(event.target.value)}
            />
          </styled.label>
          <styled.label display="flex" gap="2" alignItems="center" textStyle="sm" minH="11">
            <input
              type="checkbox"
              checked={duoConfirmed}
              onChange={event => setDuoConfirmed(event.target.checked)}
            />
            Le partenaire a donné son accord
          </styled.label>
          <Button
            type="submit"
            size="sm"
            className={control}
            variant="accent"
            disabled={!duoConfirmed || duo.isPending}
          >
            Enregistrer l’accord
          </Button>
        </styled.form>
      </Section>
    </>
  )
}
