import {
  Color,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three'
import type { Materials } from './materials'
import type { PointerState } from './pointer'

/** Studio around the marble: camera, key light, reflections, and the shadow on paper. */

const FIELD_OF_VIEW = 26

/** How a scene is lit and framed. Views own one and mutate it, nothing is allocated per frame. */
export interface Framing {
  /** Point the light turns around. */
  x: number
  y: number
  lightX: number
  lightY: number
  lightZ: number
  /** The light only follows the scene, never the pointer. */
  fixedLight: boolean
  keyIntensity: number
  environment: number
  bounce: number
  /** Half width of the shadow camera. */
  span: number
  /** Distance at which the printed shadow fades out. */
  fade: number
  floorY: number
  /** `wall`: paper behind and below. `flat`: only below. `tower`: tall scene seen from the side. */
  backdrop: 'wall' | 'flat' | 'tower'
}

export const createFraming = (framing: Partial<Framing> = {}): Framing => ({
  x: 0,
  y: 0,
  lightX: -5,
  lightY: 6,
  lightZ: 7.5,
  fixedLight: false,
  keyIntensity: 2.8,
  environment: 0.5,
  bounce: 0.75,
  span: 6,
  fade: 9,
  floorY: 0,
  backdrop: 'wall',
  ...framing,
})

/** Soft boxes of the photo studio, seen only in the reflections of the stone. */
const createEnvironment = (renderer: WebGLRenderer) => {
  const studio = new Scene()
  studio.background = new Color(0.09, 0.085, 0.09)
  const softBoxes = [
    { size: [3, 8], at: [-7, 3, 3], power: 7 },
    { size: [1.2, 9], at: [6, 2, -4], power: 11 },
    { size: [8, 3], at: [0, 8, 1], power: 3.2 },
    { size: [1, 6], at: [5, 1, 6], power: 1.6 },
    { size: [12, 12], at: [0, -6, 0], power: 0.35 },
  ] as const
  const meshes = softBoxes.map(({ size, at, power }) => {
    const material = new MeshBasicMaterial({
      color: new Color(0xffffff).multiplyScalar(power),
      side: DoubleSide,
    })
    const mesh = new Mesh(new PlaneGeometry(...size), material)
    mesh.position.fromArray(at)
    mesh.lookAt(0, 0, 0)
    studio.add(mesh)
    return mesh
  })
  const generator = new PMREMGenerator(renderer)
  const target = generator.fromScene(studio, 0.035)
  generator.dispose()
  for (const mesh of meshes) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
  return target
}

export const createStage = (
  renderer: WebGLRenderer,
  materials: Materials,
  pointer: PointerState
) => {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const scene = new Scene()
  const environment = createEnvironment(renderer)
  scene.environment = environment.texture
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 90)

  const key = new DirectionalLight(0xfff4ea, 2.7)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.radius = 8
  key.shadow.bias = -0.0012
  key.shadow.normalBias = 0.06
  key.shadow.camera.near = 0.5
  key.shadow.camera.far = 44
  const bounce = new HemisphereLight(0xffffff, 0xe23a1c, 0.75)
  scene.add(key, key.target, bounce)

  const floor = new Mesh(new PlaneGeometry(260, 60), materials.shadow)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  const wall = new Mesh(new PlaneGeometry(260, 120), materials.shadow)
  wall.receiveShadow = true
  scene.add(floor, wall)

  const eye = new Vector3()
  const target = new Vector3()
  const raycaster = new Raycaster()
  const ndc = new Vector2()

  const aim = () => {
    camera.position.copy(eye)
    camera.lookAt(target)
    camera.updateMatrixWorld()
  }

  return {
    scene,
    camera,
    eye,
    target,
    aim,
    /** Ray from the eye through a point of the screen (-1 to 1). Aim first. */
    ray(x: number, y: number) {
      raycaster.setFromCamera(ndc.set(x, y), camera)
      return raycaster.ray
    },
    hit(object: Object3D) {
      return raycaster.intersectObject(object, false)[0] ?? null
    },
    resize(aspect: number, dot: number) {
      camera.aspect = aspect
      camera.updateProjectionMatrix()
      materials.shadowUniforms.uDot.value = dot
    },
    /** Lights and opens the lens for a scene that has just been posed. */
    light(framing: Framing, ground: Color, lean: number, punch: number, now: number) {
      const { x, y, span, backdrop } = framing
      const isTower = backdrop === 'tower'
      floor.visible = !isTower || eye.y < 9
      floor.position.set(x, isTower ? -0.9 : framing.floorY, backdrop === 'flat' ? 0 : 26.6)
      wall.visible = backdrop !== 'flat'
      wall.position.set(x, 40 + y, -3.4)
      materials.shadowUniforms.uCentre.value.set(x, isTower ? y : 0, 0)
      materials.shadowUniforms.uFade.value = framing.fade

      const follow = framing.fixedLight ? 0 : 1
      key.position.set(
        x + framing.lightX + follow * pointer.slowX * 2.6,
        y + framing.lightY + follow * pointer.slowY * 1.6,
        framing.lightZ
      )
      key.target.position.set(x, y + (backdrop === 'wall' ? 1.4 : 0.4), 0)
      const frustum = key.shadow.camera
      if (frustum.right !== span) {
        frustum.left = -span
        frustum.right = span
        frustum.top = span
        frustum.bottom = -span
        frustum.updateProjectionMatrix()
      }
      key.intensity = framing.keyIntensity
      scene.environmentIntensity = framing.environment
      bounce.intensity = framing.bounce
      bounce.groundColor.copy(ground)

      if (punch > 0.01) {
        eye.x += Math.sin(now * 90) * punch * 0.06
        eye.y += Math.cos(now * 77) * punch * 0.05
      }
      const fov = FIELD_OF_VIEW + Math.min(1, Math.abs(lean)) * 5
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }
      aim()
    },
    dispose() {
      environment.dispose()
      key.dispose()
      bounce.dispose()
      floor.geometry.dispose()
      wall.geometry.dispose()
    },
  }
}
export type Stage = ReturnType<typeof createStage>
