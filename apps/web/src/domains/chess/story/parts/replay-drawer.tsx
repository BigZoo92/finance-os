import { chessComGameUrl } from '@finance-os/chess/game-id'
import { css, cx } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { chessQueries } from '../../api'
import type { ChessStoryStore, ReplayRequest } from '../story-state'
import { displayTitle, pill } from '../styles'
import { useStoryValue } from '../use-story'
import { ReplayPlayer } from './replay-player'

/** Side drawer that replays a game. A modal dialog, so it floats above the shell bars. */

const drawer = css({
  position: 'fixed',
  inset: { base: 'auto 0 0 0', md: '0 0 0 auto' },
  w: { base: 'full', md: '27rem' },
  maxW: 'none',
  h: { base: '88svh', md: '100svh' },
  maxH: 'none',
  m: '0',
  px: '6',
  py: '2.6svh',
  bg: '#160a07',
  color: '#fff',
  fontFamily: 'var(--text)',
  fontWeight: '500',
  fontSize: '15px',
  lineHeight: '1.45',
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  _backdrop: { bg: 'transparent' },
  _open: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3',
    animation: { base: 'slideInFromBottom', md: 'slideInFromRight' },
    animationDuration: 'enter',
    animationTimingFunction: 'outExpo',
  },
  _motionReduce: { animation: 'none!' },
  '& :focus-visible': { outline: '2px solid currentColor', outlineOffset: '3px' },
})
const close = css({
  alignSelf: 'flex-end',
  flexShrink: '0',
  minH: '11',
  pl: '3',
  fontWeight: '600',
  cursor: 'pointer',
})
const heading = css({ fontSize: '38px', lineHeight: '0.95' })
const link = css({ alignSelf: 'flex-start', py: '2.5', textDecoration: 'underline' })
const status = css({ display: 'grid', gap: '3', justifyItems: 'start', py: '6' })

function ReplayGame({ request }: { readonly request: ReplayRequest }) {
  const game = useQuery(chessQueries.game(request.gameId))
  if (game.data) return <ReplayPlayer detail={game.data} start={request.ply ?? null} />
  if (game.isError) {
    return (
      <div className={status} role="alert">
        <p>La partie ne s’est pas chargée.</p>
        <button type="button" className={pill} onClick={() => game.refetch()}>
          Réessayer
        </button>
      </div>
    )
  }
  return (
    <p className={status} role="status">
      Les coups arrivent
    </p>
  )
}

export function ReplayDrawer({ store }: { readonly store: ChessStoryStore }) {
  const request = useStoryValue(store, 'replay')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const isOpen = request !== null

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isOpen && !dialog.open) dialog.showModal()
    if (!isOpen && dialog.open) dialog.close()
  }, [isOpen])

  const dismiss = () => store.set({ replay: null })
  const url = request ? chessComGameUrl(request.gameId) : null
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- a click on the backdrop closes it, Escape is native
    <dialog
      ref={dialogRef}
      className={drawer}
      aria-label={request?.title ?? 'Partie'}
      data-controls=""
      onClose={dismiss}
      onClick={event => {
        if (event.target === event.currentTarget) dismiss()
      }}
    >
      {request && (
        <>
          <button type="button" className={close} onClick={dismiss}>
            Fermer
          </button>
          <h3 className={cx(displayTitle, heading)}>{request.title}</h3>
          <p>{request.detail}</p>
          <ReplayGame key={request.gameId} request={request} />
          {url && (
            <a className={link} href={url} target="_blank" rel="noopener noreferrer">
              Voir sur Chess.com
            </a>
          )}
        </>
      )}
    </dialog>
  )
}
