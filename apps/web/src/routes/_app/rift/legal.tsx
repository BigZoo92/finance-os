import { styled } from '@finance-os/styled-system/jsx'
import { createFileRoute } from '@tanstack/react-router'
import { Disclaimer, eyebrow, Section } from '@/domains/rift/components/primitives'

export const Route = createFileRoute('/_app/rift/legal')({
  staticData: { domain: 'rift' },
  component: LegalPage,
})

function LegalPage() {
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Mentions</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          Mentions, confidentialité et conditions
        </styled.h1>
        <Disclaimer>
          Brouillons rédigés pour la collecte réelle. Ils ne valent pas approbation de Riot Games et
          seront revus avant toute ouverture publique de données réelles.
        </Disclaimer>
      </styled.header>

      <Section id="rift-legal-riot" title="Avis Riot Games" kicker="Politique développeur Riot">
        <styled.p textStyle="sm" maxW="3xl">
          RIFT//OS n’est pas approuvé par Riot Games et ne reflète pas les opinions de Riot Games ni
          de quiconque officiellement impliqué dans la production ou la gestion des propriétés Riot
          Games. Riot Games et toutes les propriétés associées sont des marques commerciales ou des
          marques déposées de Riot Games, Inc.
        </styled.p>
        <styled.p textStyle="sm" maxW="3xl" lang="en">
          RIFT//OS isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot
          Games or anyone officially involved in producing or managing Riot Games properties. Riot
          Games, and all associated properties are trademarks or registered trademarks of Riot
          Games, Inc.
        </styled.p>
        <styled.p textStyle="sm" maxW="3xl">
          Données statiques de jeu (noms de champions, objets, runes) : Data Dragon, publié par Riot
          Games. Aucun visuel CommunityDragon n’est utilisé.
        </styled.p>
      </Section>

      <Section
        id="rift-legal-showcase"
        title="Vitrine synthétique"
        kicker="Ce que voit un visiteur"
      >
        <styled.p textStyle="sm" maxW="3xl">
          Tant qu’aucune clé de production Riot n’est approuvée, l’expérience publique repose sur
          une vitrine synthétique déterministe : un joueur fictif (Showcase#BZOO) et une population
          fictive aux rangs fictifs. Les noms et identifiants de champions sont des données
          publiques du jeu. Aucun joueur réel n’y figure.
        </styled.p>
      </Section>

      <Section
        id="rift-legal-privacy"
        title="Confidentialité (brouillon)"
        kicker="Collecte réelle par le propriétaire"
      >
        <styled.ul display="grid" gap="2" textStyle="sm" maxW="3xl" listStyleType="disc" pl="5">
          <li>
            Responsable : le propriétaire de l’instance, pour un usage personnel. Aucune revente,
            aucun courtage de données.
          </li>
          <li>
            Données collectées via l’API officielle Riot : identifiants publics (Riot ID, PUUID),
            rang officiel, maîtrise, historique et timelines de parties.
          </li>
          <li>
            Autres joueurs présents dans une partie : conservés tels que fournis par Riot pour
            l’analyse, jamais affichés par identité, seulement agrégés.
          </li>
          <li>
            Duo : analysé uniquement pour un partenaire qui a donné son accord, consentement daté et
            révocable.
          </li>
          <li>
            Publication : désactivée par défaut, activée explicitement par le propriétaire avec
            aperçu préalable.
          </li>
          <li>
            Conservation : tant que l’instance existe. Suppression sur demande du propriétaire.
          </li>
          <li>
            Aucune clé d’API, aucun jeton dans le navigateur, les journaux ou les messages d’erreur.
          </li>
        </styled.ul>
      </Section>

      <Section
        id="rift-legal-terms"
        title="Conditions d’utilisation (brouillon)"
        kicker="Usage loyal"
      >
        <styled.ul display="grid" gap="2" textStyle="sm" maxW="3xl" listStyleType="disc" pl="5">
          <li>
            Analyses après match uniquement : aucune information de partie en cours, aucun conseil
            en direct.
          </li>
          <li>Aucun calcul de MMR ou ELO caché, aucune alternative au classement officiel.</li>
          <li>Aucun taux de victoire d’augments ou d’objets du mode Arena.</li>
          <li>Aucune désanonymisation d’un joueur masqué par le jeu.</li>
          <li>
            Les statistiques sont calculées sur des populations collectées légalement, jamais
            extraites de sites tiers.
          </li>
          <li>
            Corrélation n’est pas causalité : chaque analyse indique sa source, sa période, son
            effectif et ses limites.
          </li>
        </styled.ul>
      </Section>
    </>
  )
}
