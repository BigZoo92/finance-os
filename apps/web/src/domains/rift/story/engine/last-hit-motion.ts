import { createLastHitTable } from './last-hit-table'
import { findHook, type SceneMotionFactory } from './scene-motion'

export const createLastHitMotion: SceneMotionFactory = (context, section) => {
  const canvas = findHook<HTMLCanvasElement>(section, 'lane')
  const table = createLastHitTable(canvas, context.store, context.host.reducedMotion)
  let time = 0
  return {
    resize: () => table.resize(context.viewport),
    update({ dt, lean }) {
      // The game keeps its own clock: it goes on when the rest of the story stands still.
      time += dt
      table.frame({ dt, time, lean })
    },
    press: ({ x, y }) => table.strike(x, y),
    leave: table.abandon,
  }
}
