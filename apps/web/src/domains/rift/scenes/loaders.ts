/** Lazy scene components: each scene is its own chunk, fetched only when shown. */
import { lazy } from 'react'

export const LazyDnaSculpture = lazy(() => import('./dna-sculpture-scene'))
export const LazyPointCloud = lazy(() => import('./point-cloud-scene'))
export const LazyInfiniteRift = lazy(() => import('./infinite-rift-scene'))
