import { CHAMPIONS } from '../kit'
import type { RiftStoryStore } from '../story-state'
import type { PageRenderer, PageTexture } from './page-renderer'
import type { PageState } from './page-state'

const TEXTURES = ['uSplash0', 'uSplash1', 'uSplash2', 'uSplash3'] as const satisfies PageTexture[]

/** Keeps the four splash textures in line with the skins chosen on the page. */
export const createSplashLoader = (
  {
    store,
    page,
    renderer,
  }: {
    readonly store: RiftStoryStore
    readonly page: PageState
    readonly renderer: PageRenderer
  },
  onChange: (champion: number) => void
) => {
  const wanted = [-1, -1, -1, -1]
  let isDisposed = false

  const load = async (champion: number, skinIndex: number) => {
    wanted[champion] = skinIndex
    const skin = CHAMPIONS[champion]?.skins[skinIndex]
    const texture = TEXTURES[champion]
    if (!skin || !texture) return
    const image = new Image()
    image.src = skin.splash
    await image.decode()
    // Another skin may have been chosen while this one was on its way.
    if (isDisposed || wanted[champion] !== skinIndex) return
    renderer.setTexture(texture, image)
    page.focus.set(skin.focus, champion * 2)
  }

  const follow = () => {
    store.get().skins.forEach((skin, champion) => {
      if (wanted[champion] === skin) return
      load(champion, skin).then(
        () => onChange(champion),
        // The current splash stays: a lost picture is not worth the story.
        () => undefined
      )
    })
  }
  const unsubscribe = store.subscribe(follow)

  return {
    ready: Promise.all(store.get().skins.map((skin, champion) => load(champion, skin))),
    dispose() {
      isDisposed = true
      unsubscribe()
    },
  }
}
