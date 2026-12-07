/** Lazy CHESS LAB scenes: each is its own chunk, fetched only when the 3D view is shown. */
import { lazy } from 'react'

export const LazyDnaSculpture = lazy(() => import('./dna-sculpture-scene'))
export const LazyOpeningGalaxy = lazy(() => import('./opening-galaxy-scene'))
export const LazyTiltLandscape = lazy(() => import('./tilt-landscape-scene'))
export const LazyMultiverse = lazy(() => import('./multiverse-scene'))
