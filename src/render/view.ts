// The renderer. Owns the Three.js scene and mirrors simulation state into it
// every frame. The sim never knows this file exists.

import * as THREE from 'three';

import type { Between } from '../between';
import type { Track } from '../sim/track';
import type { World } from '../sim/world';
import type { Car, EndReason, Racer, RacerInput, SimEvent } from '../sim/types';
import { clamp, damp, makeRng } from '../sim/mathx';
import { BIKE, COMBAT } from '../sim/config';
import { swingProgress } from '../sim/combat';
import { isBoosting } from '../sim/racer';

import { askedHour, pickSky, skyAt, type SkyPreset, SKY_PRESETS } from './palette';
import { createSky, loadSkies, type SkyHandle, type SkyPhotos, photographSky } from './sky';
import {
  buildRoad, buildPaddies,
  buildFinishLine, buildStartLine, type RoadHandle,
} from './roadmesh';
import {
  buildScenery, createPickupMesh, createPedestrianMesh, buildCrossings, makeFlag,
  type SceneryHandle, type PickupRig, type PedestrianRig,
  cullRadius,
} from './scenery';
import { createBikeRig, type BikeRig } from './bikemesh';
import { createRiderRig, poseRiding, poseRunning, type RiderRig } from './rider';
import { PED } from '../sim/pedestrians';
import { STANDING, walkPose, type WalkPose } from './walk';
import { Crowd } from './crowd';
import { Ragdoll, BikeTumble, scratchSkeleton } from './ragdoll';
import { createCarMesh, disposeCarGeometry, type CarRig } from './carmesh';
import { CAR_MODELS, carColour } from './carmodel';
import { wetness } from './bodywork';
import { buildGround } from './ground';
import { biomeAt } from '../sim/biomes';
import { Air } from './air';
import { AFTERMATH, Aftermath, type Stage } from './aftermath';
import { Arrest, type Ending, Flag } from './endings';
import { Director } from './cinema';
import { Exhausts } from './exhaust';
import { Crashes } from './physics/crashes';
import { locate, pitchAt } from './physics/place';
import { Glare } from './glare';
import { GrassField } from './grass';
import { installHeadlamps, sendShine } from './headlamps';
import { buildRaceBanner } from './racebanner';
import { LAMP_POWER, Lights } from './lights';
import { installMatte } from './matte';
import { installPacking, picturesBack, sendAhead } from './packing';
import {
  Lightning, Rain, underWeather, WEATHERS, type Landing, type Soaking, type WeatherKind,
} from './weather';
import { RacingLine } from './racingline';
import { buildRoadFeatures, type FeatureHandle } from './roadfeatures';
import { loadMasonry, type MasonryTextures } from './masonry';
import { lampsOnto } from './city/glow';
import { loadTownKit, type TownKit } from './city/kit';
import { loadPlants, type PlantLibrary } from './plants';
import { buildWater, hideFromMirror, UNREFLECTED, type Water } from './water';
import { Post, type MoverList } from './post';
import { rehearse } from './rehearsal';
import { Struggling } from './struggling';
import { installSoftShadows, penumbraScale, SHADOW, snapToTexels } from './softshadows';
import { Chase, keepInView } from './chase';
import { barWobble, CameraShake, ParticleField, roughness } from './effects';
import {
  loadGroundTextures, type GroundTextures,
} from './assets';
import { loadModels, type ModelLibrary } from './models';
import {
  buildTreeVariants, buildTurf, loadTreeLeaves, loadTurfLeaves, type TreeVariant, type TurfKit,
} from './foliage';
import { type NameTag, makeNameTag, TAG_HEIGHT, updateNameTag } from './nametag';

export type QualityLevel = 'low' | 'high';

/** Per-racer crash animation state. */
interface CrashFx {
  /** Rigid-body tumble for the bike itself. */
  tumble: BikeTumble;
  /** Doubles as fork-dive smoothing while upright, stand-up blend while down. */
  standT: number;
  /** How high off the road they were last time, and how far up the front of the bike is. */
  hop: number;
  nose: number;
  /** How fast they were going, and how hard they are speeding up, m/s². */
  speed: number;
  surge: number;
  /** Where across the road they were, and how far round from straight along it they point. */
  lateral: number;
  yaw: number;
  /** How far off the bars their hands are, 0..1. */
  arms: number;
  runPhase: number;
}

export interface GameViewOptions {
  quality?: QualityLevel | 'auto';
}

const UPRIGHT = new THREE.Quaternion();

const CAM = {
  // Tight over-the-shoulder framing: the bike should fill the lower third of
  // the screen, as it does in the games this is modelled on.
  back: 4.4,
  backSpeedGain: 1.5,
  height: 1.95,
  lookAhead: 15,
  lookHeight: 1.15,
  /**
   * Island half-width over which the camera's aim slides from the centreline
   * to the middle of the carriageway. Roughly the width of one lane, so the
   * move is spread over the first few metres of the split rather than landing
   * in one frame.
   */
  splitBlend: 3.5,
  /**
   * How quickly the camera accepts that the rider has changed sides, per
   * second. Slow enough that the swing reads as a look across rather than a
   * cut, quick enough to have finished by the time they are settled.
   */
  sideRate: 2.2,
  baseFov: 62,
  speedFov: 14,
  /** Nitrous: a little wider and a little rougher. */
  boostFov: 6,
  boostShake: 0.22,
};

/** The aspect the camera's field of view was tuned against. */
const REFERENCE_ASPECT = 16 / 9;
/**
 * Beyond this the bike starts to look like it is a street away.
 *
 * Fully preserving the horizontal view wants 1.85 on a tall phone, and that
 * reads as the camera having backed off down the road - everything shrinks.
 * Half-compensating gets the road back at the edges without pushing the rider
 * into the distance.
 */
const MAX_FOV_SCALE = 1.28;

const LOWEST_SUN = 0.34;

/** How many leaves are in the air, by country. */
const WOODED: Record<string, number> = {
  jungle: 0.9, hills: 0.5, country: 0.4, village: 0.45, mountain: 0.2, coast: 0.15, paddy: 0.1, city: 0.12,
};

/** How much of the grass a machine that is struggling still draws. */
const LOW_GRASS = 0.3;
/** A phone starts at half of it: a million triangles is a lot to hold in a hand. */
const fullGrass = (): number => (window.matchMedia('(pointer: coarse)').matches ? 0.5 : 1);

/**
 * How much to widen the vertical field of view at this aspect ratio.
 *
 * 1 on anything at least as wide as the reference, climbing as the screen
 * narrows so the horizontal view stays put. Exported for the tests, which is
 * the only way to check the maths without a GPU.
 */
export function fovScaleFor(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 1;
  if (aspect >= REFERENCE_ASPECT) return 1;
  // Square root, not the ratio itself: compensate part of the way so the view
  // widens without the rider receding.
  return Math.min(MAX_FOV_SCALE, Math.sqrt(REFERENCE_ASPECT / aspect));
}

/** As wide as this for its height, and the menu is down one side: see style.css. */
const WIDE = 4 / 3;

/** How much of the light of the sky reaches the ground. */
const SKY_LIGHT = 0.65;
/**
 * What is left of the plain light from above and below that stood in for it: some
 * comes off the land and the buildings round about, which are not in the picture.
 */
const FILL = 0.5;

export class GameView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /**
   * Widens the (vertical) field of view on a screen narrower than the one the
   * camera was tuned for.
   *
   * Three's fov is vertical, so a phone held upright keeps the same slice of
   * sky and loses the road either side - the game ends up feeling zoomed in on
   * exactly the device with the least screen. Scaling here keeps the
   * HORIZONTAL view roughly constant instead, so everyone sees the same width
   * of road.
   */
  private fovScale = 1;

  private post!: Post;
  /** How far scenery is worth drawing, set from the preset's fog density. */
  private cullRadius = 2000;
  private readonly canvas: HTMLCanvasElement;

  private world: World;
  private preset: SkyPreset;
  private sky!: SkyHandle;
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;

  private road: RoadHandle | null = null;
  private grass: GrassField | null = null;
  private lights: Lights | null = null;
  private air!: Air;
  private weather: WeatherKind = 'clear';
  private readonly rain = new Rain();
  private readonly lightning = new Lightning();
  private readonly soaking: Soaking = { wet: { value: 0 }, time: { value: 0 }, falling: { value: 0 } };
  private scenery: SceneryHandle | null = null;
  private trackProps: THREE.Group | null = null;
  private water: Water | null = null;
  private features: FeatureHandle | null = null;
  private paddies: { group: THREE.Group; dispose(): void } | null = null;

  private readonly bikeRigs = new Map<number, BikeRig>();
  private readonly nameTags = new Map<number, NameTag>();
  /** What each tag currently reads, so a rename can be spotted cheaply. */
  private readonly taggedNames = new Map<number, string>();
  private readonly riderRigs = new Map<number, RiderRig>();
  private readonly ragdolls = new Map<number, Ragdoll>();
  private readonly crashFx = new Map<number, CrashFx>();
  /** Last brake input, used for fork dive and the brake light. */
  private playerBrake = 0;
  private readonly carRigs = new Map<number, CarRig>();
  private readonly carPool = new Map<string, CarRig[]>();
  private readonly pickupRigs = new Map<number, PickupRig>();
  /** Real people if they loaded; plain figures, one rig each, if not. */
  private crowd: Crowd | null = null;
  private readonly pedRigs = new Map<number, PedestrianRig>();
  private crossingsGroup: { group: THREE.Group; dispose(): void } | null = null;
  private readonly downAnim = new Map<number, number>();

  private readonly line = new RacingLine();
  private readonly particles = new ParticleField();
  private readonly glare = new Glare();
  /** Read by the sound, so that what is heard is what is seen. */
  readonly exhausts = new Exhausts();
  /** What goes over the finished world: see overlay.ts. */
  private readonly over = new THREE.Scene();
  /** Real physics for everything that hits anything. Null where it will not run. */
  private crashes: Crashes | null = null;
  private readonly shake = new CameraShake(
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  private readonly chase = new Chase();
  /** How far the camera has gone over with the bike, in radians. */
  private tilt = 0;
  private readonly steady = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private ending: { how: EndReason; shot: Ending } | null = null;
  private readonly cast = { body: new THREE.Vector3(), bike: new THREE.Vector3(), cop: new THREE.Vector3() };
  /** When there was last something thrown for the winner. */
  private flung = 0;
  /** Whether the tank has gone up yet, once. */
  private blown = false;
  private burning = false;
  private realTime = 0;
  /**
   * Where the camera is aiming across the road, smoothed.
   *
   * Held between frames because the thing it follows is not continuous: an
   * island opens from nothing, and the moment it exists the aim point wants to
   * be half a carriageway to one side. Ramping it in and then damping what is
   * left is what keeps a split from throwing the camera sideways.
   */
  private camLookCentre = 0;
  /**
   * Which carriageway the camera believes it is on, eased between -1 and 1.
   *
   * Never read straight off `Math.sign(lateral)`. That inverts the instant a
   * rider crosses the middle of a split, and the aim point is a median plus
   * half a carriageway out on each side - so the camera was thrown twenty-odd
   * metres across the road in a single frame every time somebody changed
   * sides. Easing the side instead swings the view over as the rider crosses,
   * and leaves the ramp at the mouth of a fork alone, because the side is not
   * what changes there.
   */
  private camSide = 1;
  private time = 0;
  private quality: QualityLevel = 'high';
  private autoQuality: boolean;
  private readonly struggling = new Struggling();
  /** Whether somebody is racing on what is drawn. Loading and menus are not judged. */
  riding = false;
  private director: Director | null = null;
  /** The browser has taken the graphics away, and nothing that is drawn will be seen. */
  blind = false;
  private losses = 0;
  /** Called when it does, and again if it gives them back. */
  onBlind: ((blind: boolean) => void) | null = null;

  private textures!: GroundTextures;
  private town!: TownKit;
  private models!: ModelLibrary;
  private treeVariants: TreeVariant[] = [];
  private turf: TurfKit | null = null;
  private plants: PlantLibrary | null = null;
  private masonry: MasonryTextures = { concrete: null, setts: null };
  private skies: SkyPhotos = new Map();

  // Scratch objects reused every frame to keep the GC quiet.
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly toSun = new THREE.Vector3();
  private skyLight: THREE.WebGLRenderTarget | null = null;
  private readonly tmpSample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  private readonly tmpSlope = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

  private constructor(canvas: HTMLCanvasElement, world: World, opts: GameViewOptions) {
    this.canvas = canvas;
    this.world = world;
    this.weather = world.weather;
    this.preset = underWeather(askedHour() ?? pickSky(world.seed), this.weather);
    this.autoQuality = (opts.quality ?? 'auto') === 'auto';
    if (opts.quality === 'low' || opts.quality === 'high') this.quality = opts.quality;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // The world is smoothed on its way through the post chain. All the canvas
      // itself is ever given is one flat picture.
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    alwaysAnswer(this.renderer.getContext());
    // After three's own listeners, which ask for it back and start afresh when it comes.
    canvas.addEventListener('webglcontextlost', this.lose);
    canvas.addEventListener('webglcontextrestored', this.regain);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.preset.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    installSoftShadows();
    installHeadlamps();
    installMatte();
    installPacking(this.renderer);

    this.camera = new THREE.PerspectiveCamera(CAM.baseFov, 16 / 9, 0.3, 5000);
    this.scene.add(this.camera);
    this.camera.layers.enable(UNREFLECTED);
  }

  static async create(
    canvas: HTMLCanvasElement,
    world: World,
    opts: GameViewOptions = {},
  ): Promise<GameView> {
    const view = new GameView(canvas, world, opts);
    const preset = view.preset;
    // All side by side. Every one of them falls back to something, and none waits for ever.
    const props = loadModels();
    const [textures, models, turfLeaves, town, [plants, treeLeaves], skies, masonry, crashes] = await Promise.all([
      loadGroundTextures(view.renderer, { grass: preset.grass, grassAccent: preset.grassAccent }),
      props,
      loadTurfLeaves(),
      loadTownKit(view.renderer, props),
      loadPlants(view.renderer).then(async (all) => [all, all ? null : await loadTreeLeaves()] as const),
      loadSkies([...SKY_PRESETS.map((s) => s.key), 'overcast', 'storm', 'mist']),
      loadMasonry(view.renderer),
      Crashes.load(view.particles),
    ]);
    view.crashes = crashes;
    if (crashes) crashes.thump = (hard) => view.shake.add(hard);
    view.textures = textures;
    view.models = models;
    view.town = town;
    view.plants = plants;
    view.skies = skies;
    view.masonry = masonry;
    const foliageRng = makeRng(world.seed ^ 0x5eed);
    if (treeLeaves) view.treeVariants = buildTreeVariants({ ...turfLeaves, ...treeLeaves }, foliageRng);
    view.turf = buildTurf(turfLeaves, foliageRng);
    view.setupScene();
    view.buildWorld();
    (window as unknown as { __rbView?: GameView }).__rbView = view;
    view.applyQuality();
    view.resize();
    view.getReady();
    return view;
  }

  // ------------------------------------------------------------------ setup
  private setupScene(): void {
    const p = this.preset;
    this.scene.fog = new THREE.FogExp2(p.fog, p.fogDensity);
    this.cullRadius = cullRadius(p.fogDensity);

    this.sky = createSky(p, this.skies.get(p.photo.key) ?? null);
    this.scene.add(this.sky.mesh);

    this.hemi = new THREE.HemisphereLight(p.ambient, p.hemiGround, p.ambientIntensity * FILL);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(p.sun, p.sunIntensity);
    this.sun.castShadow = true;
    // A tight shadow frustum that rides along with the player keeps the shadow
    // map detailed where it actually matters.
    const d = SHADOW.reach;
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = SHADOW.near;
    this.sun.shadow.camera.far = SHADOW.far;
    this.sun.shadow.radius = penumbraScale(this.sun.shadow.camera);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.scene.add(this.models.fleet.group);
    for (const h of [this.models.bike, this.models.rider]) if (h) hideFromMirror(h.group);
    hideFromMirror(this.particles.points);
    this.over.add(this.particles.points);
    hideFromMirror(this.glare.mesh);
    this.over.add(this.glare.mesh);
    this.scene.add(this.line.mesh);
    this.air = new Air(p);
    hideFromMirror(this.air.group);
    this.over.add(this.air.group);
    if (this.crashes) this.scene.add(this.crashes.group);
    hideFromMirror(this.rain.group);
    this.over.add(this.rain.group);
    hideFromMirror(this.exhausts.group);
    this.scene.add(this.exhausts.group);
    this.lightParticles();

    this.lightFromSky();
    this.post = new Post(this.renderer, p);
  }

  /** Light everything with the sky there is now. */
  private lightFromSky(): void {
    const was = this.skyLight;
    try {
      const camera = new THREE.PMREMGenerator(this.renderer);
      this.skyLight = photographSky(camera, this.sky, this.preset);
      camera.dispose();
      this.scene.environment = this.skyLight.texture;
      this.scene.environmentIntensity = SKY_LIGHT;
      was?.dispose();
    } catch (err) {
      console.warn('[motorush] environment map unavailable', err);
    }
  }

  /** Build everything that depends on the current track. */
  private buildWorld(): void {
    const world = this.world;
    const ground = buildGround(world.track, world.biomes, this.textures.rock?.relief ?? null);
    this.road = buildRoad(world.track, this.preset, this.textures, ground, this.soaking, world.biomes);
    this.scene.add(this.road.group);
    this.grass = new GrassField(world.track, ground, world.biomes, this.road.patches);
    this.grass.setShare(this.quality === 'high' ? fullGrass() : LOW_GRASS);
    hideFromMirror(this.grass.group);
    this.scene.add(this.grass.group);

    // The seed, not the world's generator. Drawing from the shared one let the
    // renderer shift the simulation's random sequence - and let two riders in
    // the same room build different cities if one of them failed to load a
    // texture the other had.
    this.scenery = buildScenery(
      world.track, world.seed, this.preset, this.models,
      world.biomes, ground, this.treeVariants, this.turf, world.obstacles,
      this.textures.rock, this.plants, {
        kit: this.town, crossings: world.crossings, gates: [0, world.raceDistance], soaking: this.soaking, hollows: this.road.patches,
      },
    );
    this.scene.add(this.scenery.group);
    this.grass.keepOff = this.scenery.towns?.covers ?? null;
    this.grass.fill(world.localRacer.s);
    this.lights = new Lights(this.scenery.lamps, this.preset, this.glare);

    this.water = buildWater(world.track, ground, this.preset);
    this.water.setMirror(this.quality === 'high');
    this.scene.add(this.water.group);

    this.features = buildRoadFeatures(
      world.track, ground, this.road.materials, this.masonry, this.preset.night,
      { soaking: this.soaking, patches: this.road.patches },
    );
    this.scene.add(this.features.group);

    this.paddies = buildPaddies(world.track, ground, this.road.materials.lawn);
    this.scene.add(this.paddies.group);

    this.trackProps = new THREE.Group();
    this.trackProps.add(buildStartLine(world.track));
    this.trackProps.add(buildFinishLine(world.track, world.raceDistance));
    this.trackProps.add(
      buildRaceBanner(world.track, 0, 'START', this.soaking.time),
      buildRaceBanner(world.track, world.raceDistance, 'FINISH', this.soaking.time),
    );
    this.scene.add(this.trackProps);

    for (const pickup of world.pickups) {
      const rig = createPickupMesh(pickup.type);
      const at = world.track.toWorld(pickup.s, pickup.lateral);
      rig.root.position.set(at.x, at.y + 1.25, at.z);
      this.pickupRigs.set(pickup.id, rig);
      this.scene.add(rig.root);
    }

    this.crossingsGroup = buildCrossings(world.track, world.crossings);
    this.scene.add(this.crossingsGroup.group);

    if (this.models.crowd) {
      this.crowd = new Crowd(this.models.crowd, world.pedestrians, this.scenery.towns?.liftAt ?? (() => 0), makeFlag);
      this.scene.add(this.crowd.group);
    } else for (const ped of world.pedestrians) {
      const rig = createPedestrianMesh(ped.colour, ped.kind, ped.id);
      rig.root.visible = false;
      this.pedRigs.set(ped.id, rig);
      this.scene.add(rig.root);
    }

    if (this.scenery.towns) {
      const lit = [this.road.group, this.features.group];
      if (this.crowd) lit.push(this.crowd.group);
      lampsOnto(lit, this.scenery.towns.glow);
    }
    this.crashes?.enter(world, ground, {
      scenery: this.scenery.solids, features: this.features.solids, streets: this.scenery.towns,
    }, {
      bikes: this.bikeRigs, riders: this.riderRigs, cars: this.carRigs,
      people: this.crowd ? { get: (id) => this.crowd?.figure(id) } : this.pedRigs,
    });

    this.chase.reset();
    this.camLookCentre = 0;
    this.camSide = Math.sign(world.localRacer.lateral || 1);
  }

  /** Warming up only saves time, so nobody is kept on the loading screen because it failed. */
  private getReady(): void {
    try {
      this.warm();
    } catch (err) {
      console.warn('[motorush] could not draw the race ahead of time', err);
    }
  }

  /**
   * Draw one of everything while there is a loading screen up.
   *
   * Shaders are compiled the first time each is used, and what is compiled
   * depends on what it is being drawn into - so preparing them for the screen,
   * when the world goes into the post chain, prepared nothing. The first frame of
   * a race built twenty-five of them and every bike on the grid: 0.3 s, with the
   * lights about to go out.
   */
  private warm(): void {
    this.syncRacers(0);
    this.syncTraffic();
    this.syncPedestrians(0);
    this.updateCamera(0);
    this.updateSun();
    const everybody = (): void => {
      this.models.fleet.prime();
      this.crowd?.prime();
    };
    everybody();
    this.post.prepare(this.scene, this.camera);
    this.water?.prepare(this.renderer, this.scene, this.camera);
    this.features?.prepare(this.renderer);
    sendAhead(this.renderer, this.scene);
    // Twice, because three draws the shadows before it has counted the lights. A
    // scene's first frame compiles every shadow as if there were no lamps in it,
    // and the second compiles them all again: the player's first, if not ours.
    this.render(0);
    everybody();
    this.scenery?.towns?.prepare(() => this.post.prepare(this.scene, this.camera, true));
    rehearse(this.scene, (all, reflected) => {
      this.post.prepare(this.scene, all, true);
      this.water?.prepare(this.renderer, this.scene, reflected);
    });
    rehearse(this.over, (all) => this.post.prepareOver(this.over, all));
    // And the plain picture's, if this machine might yet be given it. Everything lit
    // is built differently without shadows, and the moment for finding that out is
    // not mid-race on a machine that cannot keep up as it is. Nothing here uses them,
    // so nothing waits: the driver gets on with it by itself.
    if (this.autoQuality && this.quality === 'high') {
      this.setShadows(false);
      this.post.prepare(this.scene, this.camera);
      this.setShadows(true);
    }
    this.render(0);
  }

  private readonly lose = (): void => {
    this.blind = true;
    this.losses++;
    this.onBlind?.(true);
  };

  /**
   * A card that was lost and found has forgotten everything. Every shader is to be
   * built again and every picture sent up before anybody rides on, and the light of
   * the sky was made on it and has no other copy.
   */
  private readonly regain = async (): Promise<void> => {
    // Still loading, if there is nothing to draw with yet, and all of this is still to come.
    if (this.post) {
      const { losses } = this;
      this.post.prepare(this.scene, this.camera);
      sendAhead(this.renderer, this.scene);
      await picturesBack();
      // Lost again since, and perhaps found again: there is another of these to see to that.
      if (losses !== this.losses) return;
      this.lightFromSky();
      this.getReady();
    }
    this.blind = false;
    this.onBlind?.(false);
  };

  /** Swap in a fresh race (new seed means a new track, so this rebuilds). */
  rebuild(world: World): void {
    this.teardownWorld();
    this.world = world;
    const { weather } = world;
    const nextPreset = underWeather(askedHour() ?? pickSky(world.seed), weather);
    if (nextPreset.key !== this.preset.key || weather !== this.weather) this.setSky(nextPreset, weather);
    this.shake.reset();
    this.exhausts.reset();
    this.buildWorld();
    this.getReady();
  }

  /** Everything about the sky and the light it gives, which can be changed on any road. */
  private setSky(preset: SkyPreset, weather: WeatherKind): void {
    const before = this.preset.photo.key;
    this.weather = weather;
    this.preset = preset;
    this.scene.remove(this.sky.mesh);
    this.sky.dispose();
    this.sky = createSky(this.preset, this.skies.get(this.preset.photo.key) ?? null);
    // Off the card, not out of the game: it goes back when it is next that hour.
    // One of these is the size of ten of the packed pictures.
    if (before !== this.preset.photo.key) this.skies.get(before)?.dispose();
    this.scene.add(this.sky.mesh);
    this.lightFromSky();
    (this.scene.fog as THREE.FogExp2).color.set(this.preset.fog);
    (this.scene.fog as THREE.FogExp2).density = this.preset.fogDensity;
    this.cullRadius = cullRadius(this.preset.fogDensity);
    this.sun.color.set(this.preset.sun);
    this.sun.intensity = this.preset.sunIntensity;
    this.hemi.color.set(this.preset.ambient);
    this.hemi.groundColor.set(this.preset.hemiGround);
    this.hemi.intensity = this.preset.ambientIntensity * FILL;
    this.post.setSky(this.preset);
    this.air.setSky(this.preset);
    this.lightParticles();
    this.lights?.setSky(this.preset);
    this.scenery?.setSky(this.preset);
    this.water?.setSky(this.preset);
    this.features?.setLamps(this.preset.night);
    this.renderer.toneMappingExposure = this.preset.exposure;
  }

  private teardownWorld(): void {
    this.crashes?.leave();
    // Tags first: they are children of the bike roots, so disposing the rigs
    // out from under them would leak a canvas texture per rider per race.
    for (const tag of this.nameTags.values()) {
      tag.sprite.removeFromParent();
      tag.dispose();
    }
    this.nameTags.clear();
    this.taggedNames.clear();

    for (const rig of this.bikeRigs.values()) {
      this.scene.remove(rig.root);
      rig.dispose();
    }
    this.bikeRigs.clear();
    for (const rig of this.riderRigs.values()) {
      rig.root.removeFromParent();
      rig.dispose();
    }
    this.riderRigs.clear();
    this.ragdolls.clear();
    this.crashFx.clear();
    this.downAnim.clear();

    for (const rig of this.carRigs.values()) {
      this.scene.remove(rig.root);
      rig.dispose();
    }
    this.carRigs.clear();
    for (const pool of this.carPool.values()) {
      for (const rig of pool) rig.dispose();
    }
    this.carPool.clear();

    for (const rig of this.pickupRigs.values()) {
      this.scene.remove(rig.root);
      rig.dispose();
    }
    this.pickupRigs.clear();

    for (const rig of this.pedRigs.values()) {
      this.scene.remove(rig.root);
      rig.dispose();
    }
    this.pedRigs.clear();
    this.crowd?.group.removeFromParent();
    this.crowd?.dispose();
    this.crowd = null;

    if (this.crossingsGroup) {
      this.scene.remove(this.crossingsGroup.group);
      this.crossingsGroup.dispose();
      this.crossingsGroup = null;
    }

    if (this.road) {
      this.scene.remove(this.road.group);
      this.road.dispose();
      this.road = null;
      if (this.grass) this.scene.remove(this.grass.group);
      this.grass?.dispose();
      this.grass = null;
      this.lights = null;
    }
    if (this.scenery) {
      this.scene.remove(this.scenery.group);
      this.scenery.dispose();
      this.scenery = null;
    }
    if (this.trackProps) {
      this.scene.remove(this.trackProps);
      scrap(this.trackProps);
      this.trackProps = null;
    }
    if (this.water) {
      this.scene.remove(this.water.group);
      this.water.dispose();
      this.water = null;
    }
    if (this.features) {
      this.scene.remove(this.features.group);
      this.features.dispose();
      this.features = null;
    }
    if (this.paddies) {
      this.scene.remove(this.paddies.group);
      this.paddies.dispose();
      this.paddies = null;
    }
  }

  // -------------------------------------------------------------- quality
  private setShadows(on: boolean): void {
    this.renderer.shadowMap.enabled = on;
    this.sun.castShadow = on;
  }

  private applyQuality(): void {
    const high = this.quality === 'high';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, high ? 1.75 : 1));
    this.setShadows(high);
    this.sun.shadow.mapSize.set(SHADOW.size, SHADOW.size);
    this.post.bloom.enabled = high;
    this.post.setFull(high);
    this.water?.setMirror(high);
    this.grass?.setShare(high ? fullGrass() : LOW_GRASS);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !high) m.castShadow = false;
    });
    this.resize();
  }

  setRacingLine(on: boolean): void {
    this.line.setOn(on);
  }

  setQuality(level: QualityLevel): void {
    if (this.quality === level) return;
    this.quality = level;
    this.autoQuality = false;
    this.applyQuality();
  }

  private monitorPerformance(dtMs: number): void {
    if (!this.autoQuality || this.quality === 'low') return;
    if (!this.riding) {
      this.struggling.rest();
      return;
    }
    if (!this.struggling.frame(dtMs)) return;
    console.info('[motorush] dropping to low quality: this machine cannot draw the full picture');
    this.quality = 'low';
    this.applyQuality();
  }

  // ---------------------------------------------------------------- events
  /** Turn simulation events into sparks, dust and camera shake. */
  handleEvents(events: readonly SimEvent[]): void {
    const player = this.world.localRacer;
    for (const e of events) {
      this.crashes?.handle(e);
      switch (e.type) {
        case 'crash': {
          // With physics running, sparks come off whatever actually scrapes.
          const at = this.worldPos(e.racer, 0.5);
          if (!this.crashes) this.particles.sparks(at, e.racer === player ? 34 : 18, 0xffc061);
          if (e.racer === player) this.shake.add(0.75);
          else if (this.near(e.racer)) this.shake.add(0.16);
          break;
        }
        case 'scrape': {
          const at = this.worldPos(e.racer, 0.4);
          this.particles.sparks(at, 8, 0xffe08a);
          if (e.racer === player) this.shake.add(0.2);
          break;
        }
        case 'jump': {
          this.particles.sparks(this.worldPos(e.racer, 0.2), 12, 0xffe08a);
          this.particles.burst(this.worldPos(e.racer, 0.3), 0xb9ab94, 14);
          if (e.racer === player) this.shake.add(0.4);
          break;
        }
        case 'hit': {
          const at = this.worldPos(e.victim, 1.2);
          this.particles.sparks(at, e.weapon === 'fist' ? 8 : 14, 0xff7a4a);
          if (e.victim === player) this.shake.add(0.34);
          else if (e.attacker === player) this.shake.add(0.12);
          break;
        }
        case 'bump':
          if (e.a === player || e.b === player) this.shake.add(0.1);
          break;
        case 'pickup': {
          const rig = this.pickupRigs.get(e.pickup.id);
          if (rig) rig.root.visible = false;
          const tint = e.kind === 'health' ? 0x25d366 : 0xd98b3a;
          this.particles.burst(this.worldPos(e.racer, 1.1), tint);
          break;
        }
        case 'holeshot':
          this.shake.add(0.3);
          break;
        case 'pedestrianHit': {
          const at = this.world.track.toWorld(e.pedestrian.s, e.pedestrian.lateral, this.tmpSample);
          this.particles.burst(this.tmpVec.set(at.x, at.y + 1, at.z), 0xffd08a, 12);
          if (e.racer === player) this.shake.add(0.22);
          break;
        }
        default:
          break;
      }
    }
  }

  private near(r: Racer): boolean {
    return Math.abs(r.s - this.world.localRacer.s) < 45;
  }

  private worldPos(r: Racer, height: number): THREE.Vector3 {
    const p = this.world.track.toWorld(r.s, r.lateral, this.tmpSample);
    return this.tmpVec.set(p.x, p.y + height, p.z);
  }

  // ----------------------------------------------------------------- frame
  /**
   * `between` says where everybody is, part of the way from one step to the next, and
   * `real` how long it has been by the clock, if the world is going slower than that.
   */
  render(dt: number, playerInput?: Readonly<RacerInput>, between?: Between, real = dt): void {
    this.realTime = real;
    this.time += dt;
    this.playerBrake = playerInput?.brake ?? 0;
    // Physics goes by the steps, like the race, so it has to see where they ended.
    this.crashes?.update(dt);
    if (between) between.draw(this.world, () => this.paint(dt, playerInput));
    else this.paint(dt, playerInput);
  }

  private paint(dt: number, playerInput?: Readonly<RacerInput>): void {
    this.syncRacers(dt);
    this.syncTraffic();
    this.syncPickups(dt);
    this.syncPedestrians(dt);

    this.particles.update(dt);
    this.shake.update(dt);
    this.updateWeather(dt);
    this.sky.update(this.time, this.lightning.flash);
    this.updateCamera(dt, playerInput);
    this.updateSun();
    this.water?.update(this.time);
    this.lights?.update(this.bikeRigs, this.carRigs.values(), this.world.localRacer.id, this.playerBrake, this.camera);
    this.exhausts.update(
      dt, this.time, this.world, this.bikeRigs, this.camera, playerInput?.throttle ?? 0, this.particles,
    );
    this.scenery?.towns?.update({
      camera: this.camera, dt, time: this.time, rider: this.worldPos(this.world.localRacer, 0), lit: this.lights?.lampLights ?? [], full: LAMP_POWER,
    });
    this.air.update(this.camera.position, this.time, dt, WOODED[biomeAt(this.world.biomes, this.world.localRacer.s)] ?? 0.25);
    this.grass?.update(this.world.localRacer.s, this.time);
    this.line.update(this.world.track, this.world.localRacer, dt);
    if (this.director || this.ending) this.line.mesh.visible = false;

    this.models.fleet.update(this.camera);
    sendShine();
    this.water?.reflect(this.renderer, this.scene, this.camera);
    const rider = this.world.localRacer;
    this.listMovers();
    this.post.render({
      scene: this.scene,
      camera: this.camera,
      sun: this.sun,
      beams: this.lights?.beams ?? null,
      fire: this.exhausts,
      over: this.over,
      toSun: this.tmpVec2.set(...this.preset.sunDir).normalize(),
      dt,
      time: this.time,
      floor: this.world.track.sampleAt(rider.s, this.tmpSample).y,
      rush: clamp(rider.speed / BIKE.maxSpeed, 0, 1),
      wet: WEATHERS[this.weather].wet,
      rain: WEATHERS[this.weather].rain,
    });
    this.monitorPerformance(this.realTime * 1000);
  }

  private syncRacers(dt: number): void {
    const world = this.world;
    const field = world.field;
    const live = new Set<number>();

    for (const r of field) {
      live.add(r.id);
      let bike = this.bikeRigs.get(r.id);
      if (!bike) {
        bike = createBikeRig(r.color, r.kind, this.models.bike);
        this.bikeRigs.set(r.id, bike);
        this.scene.add(bike.root);

        const accent = r.kind === 'cop' ? 0xdfe4ea : 0xf0f0ea;
        const rider = createRiderRig(r.color, accent, r.kind, this.models.rider);
        this.riderRigs.set(r.id, rider);
        bike.chassis.add(rider.root);
        rider.root.position.copy(bike.seatOffset);

        this.ragdolls.set(r.id, new Ragdoll());
        this.crashFx.set(r.id, { tumble: new BikeTumble(), standT: 0, runPhase: 0, hop: 0, nose: 0, speed: r.speed, surge: 0, lateral: r.lateral, yaw: 0, arms: 0 });

        // Hung off the root rather than the chassis so the name stays upright
        // while the bike leans and cartwheels underneath it.
        const tag = makeNameTag(r.name);
        this.nameTags.set(r.id, tag);
        this.taggedNames.set(r.id, r.name);
        this.over.add(tag.sprite);
        hideFromMirror(bike.root);
      }
      this.poseRacer(bike, r, dt);

      // A rider who joined mid-race arrives already named; their bike was
      // built wearing a bot's name, so the baked texture has to be redrawn.
      if (this.taggedNames.get(r.id) !== r.name) {
        const stale = this.nameTags.get(r.id);
        if (stale) {
          stale.sprite.removeFromParent();
          stale.dispose();
        }
        const fresh = makeNameTag(r.name);
        this.nameTags.set(r.id, fresh);
        this.taggedNames.set(r.id, r.name);
        this.over.add(fresh.sprite);
      }

      const tag = this.nameTags.get(r.id);
      if (tag) {
        // Never over your own head, and never over a rider on the floor -
        // a label hovering above a crash reads as a glitch.
        const isMe = r.id === this.world.localRacer.id;
        updateNameTag(
          tag,
          Math.abs(r.s - this.world.localRacer.s),
          !isMe && r.state !== 'down' && !this.director && !this.ending,
        );
        tag.sprite.position.copy(bike.root.position);
        tag.sprite.position.y += TAG_HEIGHT;
      }
    }

    // Retire rigs for racers that have left the field (a cop giving up).
    for (const [id, bike] of this.bikeRigs) {
      if (live.has(id)) continue;
      this.scene.remove(bike.root);
      bike.dispose();
      this.bikeRigs.delete(id);
      const tag = this.nameTags.get(id);
      if (tag) {
        tag.sprite.removeFromParent();
        tag.dispose();
        this.nameTags.delete(id);
        this.taggedNames.delete(id);
      }
      const rider = this.riderRigs.get(id);
      if (rider) {
        rider.root.removeFromParent();
        rider.dispose();
        this.riderRigs.delete(id);
      }
      this.ragdolls.delete(id);
      this.crashFx.delete(id);
      this.downAnim.delete(id);
    }
  }

  private poseRacer(bike: BikeRig, r: Racer, dt: number): void {
    const track = this.world.track;
    const rider = this.riderRigs.get(r.id);
    const ragdoll = this.ragdolls.get(r.id);
    const fx = this.crashFx.get(r.id);
    if (!rider || !ragdoll || !fx) return;

    const slip = this.crashes?.slip(r);
    const p = track.toWorld(r.s + (slip?.s ?? 0), r.lateral + (slip?.lateral ?? 0), this.tmpSample);
    // r.hop lifts the whole rig, so the rider and their shadow go up with it.
    bike.root.position.set(p.x, p.y + r.hop, p.z);
    // Pointing where it is going, which is not always where the road is. Worked out from
    // where it has been, since that is all anybody is told about somebody else's.
    const over = r.lateral - fx.lateral;
    fx.lateral = r.lateral;
    if (dt > 0 && Math.abs(over) < 2.5) {
      fx.yaw = damp(fx.yaw, clamp(Math.atan2(over / dt, Math.max(r.speed, 9)), -0.6, 0.6), 9, dt);
    }
    bike.root.rotation.y = p.heading - (r.state === 'ride' ? fx.yaw : 0);

    const offRoad = track.isOffRoad(r.lateral, r.s);
    const wasDown = (this.downAnim.get(r.id) ?? 0) > 0.5;
    const isDown = r.state === 'down';
    const down = damp(this.downAnim.get(r.id) ?? 0, isDown ? 1 : 0, isDown ? 12 : 5, dt);
    this.downAnim.set(r.id, down);

    if (this.crashes?.show(r, bike, rider, this.scene)) return;

    // ---------------------------------------------------------- the bike
    bike.frontWheel.rotation.x = -r.wheelAngle;
    bike.rearWheel.rotation.x = -r.wheelAngle;

    if (isDown) {
      // Real rigid-body tumble: gravity, spin, bounce, then grind to a stop.
      fx.tumble.step(dt);
      if (r.riderPhase === 'lifting' || r.riderPhase === 'mounting') {
        // Being hauled back onto its wheels.
        fx.tumble.quaternion.slerp(UPRIGHT, Math.min(1, dt * 4.5));
        fx.tumble.offset.multiplyScalar(Math.max(0, 1 - dt * 5));
      }
      bike.chassis.position.copy(fx.tumble.offset);
      bike.chassis.quaternion.copy(fx.tumble.quaternion);
      bike.setDive(0);
      // No contact patch while it is cartwheeling through the air.
      const grounded = fx.tumble.offset.y < 0.35;
      for (const blob of bike.contactShadows) blob.visible = grounded;
    } else {
      // The dark under the wheels is where they touch, so there is none in the air.
      for (const blob of bike.contactShadows) blob.visible = r.hop < 0.12;
      // Up by the front and down by the front, read off the height rather than the
      // speed upwards, which nobody is sent.
      const rising = dt > 0 ? (r.hop - fx.hop) / dt : 0;
      if (fx.hop > 0.35 && r.hop < 0.05 && r === this.world.localRacer) this.shake.add(0.25);
      fx.hop = r.hop;
      // On the ground it is the weight going back and forward: sat down on its back
      // wheel under power, the front in the air if there is enough of it, and up on its
      // nose with both brakes on.
      const surge = dt > 0 ? clamp((r.speed - fx.speed) / dt, -30, 30) : 0;
      fx.speed = r.speed;
      fx.surge = damp(fx.surge, surge, 9, dt);
      const poise = fx.surge > 0
        ? fx.surge * 0.0035 + clamp((fx.surge - 9.5) / 4, 0, 1) * 0.17
        : fx.surge * 0.003 - clamp((-fx.surge - 13) / 5, 0, 1) * 0.05;
      fx.nose = damp(fx.nose, r.hop > 0.02 ? clamp(rising * 0.06, -0.2, 0.34) : poise, r.hop > 0.02 ? 13 : 6, dt);
      // Asked for more than the tyre has.
      if (r.slide > 0.06 && r.hop === 0 && Math.random() < Math.min(0.9, r.slide * 3)) {
        const back = track.toWorld(r.s - 0.8, r.lateral, this.tmpSample);
        this.particles.smoke(this.tmpVec.set(back.x, back.y + 0.3, back.z), 2, 0xd8d6d0);
      }
      // Over on the shoulder of the tyre, which is as far from the middle of it as the
      // bottom is.
      bike.chassis.position.set(0, Math.abs(Math.sin(r.lean)) * 0.05, 0);
      bike.chassis.quaternion.identity();
      bike.chassis.rotation.x = pitchAt(this.world.track, r.s) + fx.nose;
      bike.chassis.rotation.y = 0;
      // Lean: positive lean tips to the rider's right, which is -Z rotation.
      const wobble = barWobble(
        this.time, r.id, roughness(clamp(r.speed / BIKE.maxSpeed, 0, 1), offRoad),
      );
      bike.chassis.rotation.z = -r.lean * (1 - down) + wobble * 0.3;
      // Fork dive under braking and from the weight transfer of hard accel.
      const braking = Math.max(r.id === this.world.localRacer.id ? this.playerBrake : 0, clamp((-fx.surge - 4) / 10, 0, 1));
      const dive = clamp(braking * 0.85 + (r.stagger > 0 ? 0.3 : 0), 0, 1);
      // Smooth the travel so the forks settle rather than snapping.
      fx.standT = damp(fx.standT, dive, 9, dt);
      bike.setDive(fx.standT);
      // Counter-steer the front wheel into the corner.
      bike.steering.rotation.y = clamp(-r.lean * 0.35, -0.3, 0.3) + wobble;
    }

    if (bike.lightBar) {
      const phase = Math.floor(this.time * 6) % 2;
      const lamps = bike.lightBar.children as THREE.Mesh[];
      lamps.forEach((lamp, i) => {
        const m = lamp.material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = i === phase ? 4.5 : 0.25;
      });
    }

    // --------------------------------------------------------- the rider
    if (isDown && !wasDown) {
      // Just went down: snapshot the rider in world space and throw them.
      this.launchRagdoll(r, bike, rider, ragdoll, fx);
    }

    if (isDown) {
      if (r.riderPhase === 'tumble' && ragdoll.active) {
        ragdoll.step(dt, p.y);
        ragdoll.writeInto(rider.skeleton);
        rider.apply();
      } else {
        // Up, back to the bike, pick it up, get on.
        this.poseRecoveringRider(r, rider, ragdoll, fx, dt);
      }
    } else {
      if (rider.root.parent !== bike.chassis) {
        // Back on board.
        rider.root.removeFromParent();
        bike.chassis.add(rider.root);
        ragdoll.stop();
        fx.tumble.stop();
        fx.standT = 0;
      }
      rider.root.position.copy(bike.seatOffset);
      rider.root.rotation.set(0, 0, 0);
      rider.root.scale.setScalar(1);

      const speedNorm = clamp(r.speed / BIKE.maxSpeed, 0, 1);
      const braking = r.id === this.world.localRacer.id ? this.playerBrake : 0;
      // Spread wide for having won it, and up for the police.
      const free = (r.state === 'finished' && r.place === 1 && r.speed > 3) || (r.state === 'busted' && r.kind !== 'cop');
      fx.arms = damp(fx.arms, free ? 1 : 0, 9, dt);
      poseRiding(rider.skeleton, {
        arms: fx.arms,
        raised: r.state === 'busted' ? 1 : 0,
        tuck: speedNorm * speedNorm,
        lean: clamp(r.lean / BIKE.leanMax, -1, 1),
        brake: braking,
        swingDir: r.attackDir,
        swing: swingProgress(r),
        steer: bike.steering.rotation.y,
      });
      this.crashes?.sway(r, bike, rider);
      rider.apply();
      rider.setClubVisible(r.weapon !== 'fist', r.attackDir);
    }

    // --- surface FX ------------------------------------------------------
    // Only spend particles on riders the camera can actually see.
    const visible = Math.abs(r.s - this.world.localRacer.s) < 70;
    if (visible) {
      if (r.state === 'ride' && offRoad && r.speed > 6 && Math.random() < 0.55) {
        this.particles.dust(this.worldPos(r, 0.15), 2);
      } else if (isDown && r.speed > 5 && Math.random() < 0.6) {
        this.particles.sparks(this.worldPos(r, 0.25), 3, 0xffb066);
      }
    }
  }

  /** Detach the rider and hand them to the physics solver. */
  private launchRagdoll(
    r: Racer,
    bike: BikeRig,
    rider: RiderRig,
    ragdoll: Ragdoll,
    fx: CrashFx,
  ): void {
    // Snapshot the current pose in world space before re-parenting.
    rider.root.updateWorldMatrix(true, false);
    for (let i = 0; i < rider.skeleton.length; i++) {
      scratchSkeleton[i].copy(rider.skeleton[i]).applyMatrix4(rider.root.matrixWorld);
    }
    rider.root.removeFromParent();
    this.scene.add(rider.root);
    rider.root.position.set(0, 0, 0);
    rider.root.rotation.set(0, 0, 0);

    // Inherit the bike's velocity, plus an upward kick and a tumble.
    const heading = this.world.track.headingAt(r.s);
    const severity = 0.4 + r.downSeverity * 0.6;
    this.tmpVec.set(
      -Math.sin(heading) * r.speed,
      3.2 + severity * 4.5,
      -Math.cos(heading) * r.speed,
    );
    this.tmpVec2.set(
      (Math.random() - 0.5) * 9 * severity,
      (Math.random() - 0.5) * 5 * severity,
      (Math.random() - 0.5) * 9 * severity,
    );
    ragdoll.launch(scratchSkeleton, this.tmpVec, this.tmpVec2);
    ragdoll.writeInto(rider.skeleton);
    rider.apply();
    rider.setClubVisible(false, 0);

    // Kick the bike into its own tumble.
    fx.tumble.launch(r.downSeverity, r.speed);
    fx.standT = 0;
    fx.runPhase = 0;
  }

  /** Rider is up: walk back, haul the bike upright, climb on. */
  private poseRecoveringRider(
    r: Racer,
    rider: RiderRig,
    ragdoll: Ragdoll,
    fx: CrashFx,
    dt: number,
  ): void {
    if (ragdoll.active) ragdoll.stop();
    if (rider.root.parent !== this.scene) {
      rider.root.removeFromParent();
      this.scene.add(rider.root);
    }

    // The simulation owns where they are; mirror it exactly so the two never
    // drift apart.
    const at = this.world.track.toWorld(
      r.s + r.riderThrow,
      r.lateral + r.riderLateralThrow,
      this.tmpSample,
    );
    rider.root.position.set(at.x, at.y, at.z);
    // Facing the bike they are heading for.
    rider.root.rotation.set(0, at.heading + Math.PI, 0);

    switch (r.riderPhase) {
      case 'standing':
        // Getting off the floor: blend up out of the crouch, no stride yet.
        fx.standT = Math.min(1, fx.standT + dt * 2.2);
        poseRunning(rider.skeleton, 0, fx.standT);
        break;

      case 'running':
        fx.standT = Math.min(1, fx.standT + dt * 3.2);
        fx.runPhase += dt * 11;
        poseRunning(rider.skeleton, fx.runPhase, fx.standT);
        break;

      case 'lifting': {
        // Standing over the bike, heaving it upright: crouch down and pull up.
        fx.runPhase += dt * 2;
        const pull = 0.5 - Math.cos(Math.min(Math.PI, fx.runPhase)) * 0.5;
        poseRunning(rider.skeleton, 0, 0.45 + pull * 0.5);
        rider.root.rotation.y = at.heading + Math.PI * 0.5;
        break;
      }

      case 'mounting':
        // Leg over: rise into the riding crouch as they settle onto the seat.
        fx.runPhase += dt;
        poseRunning(rider.skeleton, 0, 1);
        rider.root.rotation.y = at.heading + Math.PI * 0.25;
        break;

      default:
        poseRunning(rider.skeleton, fx.runPhase, fx.standT);
        break;
    }
    rider.apply();
  }

  private syncTraffic(): void {
    const world = this.world;
    const live = new Set<number>();

    for (const car of world.traffic.cars) {
      if (!car.active) continue;
      live.add(car.id);
      let rig = this.carRigs.get(car.id);
      // A recycled car can change type, which means a different body.
      if (rig && rig.type.key !== car.type.key) {
        this.releaseCar(car.id, rig);
        rig = undefined;
      }
      if (!rig) {
        rig = this.acquireCar(car);
        this.carRigs.set(car.id, rig);
        this.scene.add(rig.root);
      }
      this.poseCar(rig, car);
    }

    for (const [id, rig] of this.carRigs) {
      if (!live.has(id)) this.releaseCar(id, rig);
    }
  }

  private acquireCar(car: Car): CarRig {
    const pool = this.carPool.get(car.type.key);
    const reused = pool?.pop();
    if (reused) {
      reused.paint(carColour(car.id, car.color));
      return reused;
    }
    const options = CAR_MODELS[car.type.key];
    // Pick a body variant deterministically from the car's identity.
    const name = options?.[(car.id + car.laneIndex) % options.length] ?? '';
    return createCarMesh(car.type, carColour(car.id, car.color), this.models.cars.get(name));
  }

  private releaseCar(id: number, rig: CarRig): void {
    this.scene.remove(rig.root);
    this.carRigs.delete(id);
    let pool = this.carPool.get(rig.type.key);
    if (!pool) {
      pool = [];
      this.carPool.set(rig.type.key, pool);
    }
    this.crashes?.mend(rig);
    // Cap the pool so a long race cannot leak rigs.
    if (pool.length < 8) pool.push(rig);
    else rig.dispose();
  }

  private poseCar(rig: CarRig, car: Car): void {
    // Its half of the road may be the far side of a roundabout from ours.
    const far = car.dir === -1 ? this.world.track.oncoming(car.s, car.lateral, this.tmpSample) : null;
    if (far) {
      rig.root.position.set(far.x, far.y, far.z);
      rig.root.rotation.set(0, far.heading, 0);
      this.crashes?.poseCar(rig, car.id);
      return;
    }
    const p = this.world.track.toWorld(car.s, car.lateral, this.tmpSample);
    rig.root.position.set(p.x, p.y, p.z);
    // Oncoming cars face the other way down the track, and a hill the other way up.
    rig.root.rotation.set(pitchAt(this.world.track, car.s) * car.dir, p.heading + (car.dir === 1 ? 0 : Math.PI), 0, 'YXZ');
    rig.drive(car.s * car.dir, car.brake);
    this.crashes?.poseCar(rig, car.id);
  }

  private syncPickups(dt: number): void {
    for (const pickup of this.world.pickups) {
      const rig = this.pickupRigs.get(pickup.id);
      if (!rig) continue;
      if (pickup.taken) {
        rig.root.visible = false;
        continue;
      }
      // Only animate the ones you can actually see.
      const ds = pickup.s - this.world.localRacer.s;
      const visible = ds > -30 && ds < 320 && !this.director && !this.ending;
      rig.root.visible = visible;
      if (visible) {
        rig.spin.rotation.y += dt * 2.2;
        rig.root.position.y += Math.sin(this.time * 2 + pickup.id) * dt * 0.35;
      }
    }
  }

  /** Position and animate the crowd near the player. */
  private syncPedestrians(dt: number): void {
    const playerS = this.world.localRacer.s;
    if (this.crowd) {
      this.crashes?.showPeople();
      this.crowd.update(
        this.world.pedestrians, this.world.track, this.camera, playerS,
        { behind: 60, ahead: PED.activeRange }, dt,
      );
      return;
    }
    for (const ped of this.world.pedestrians) {
      const rig = this.pedRigs.get(ped.id);
      if (!rig) continue;
      const ds = ped.s - playerS;
      // Never draw somebody the simulation has stopped thinking about. The
      // crowd is only stepped within PED.activeRange, but this used to draw it
      // to 300m - so every crosser between the two was rendered frozen
      // mid-stride, standing motionless in a live carriageway. They were not
      // walking on the road; they were parked on it.
      const visible = ds > -60 && ds < PED.activeRange;
      rig.root.visible = visible;
      if (!visible) continue;
      if (this.crashes?.showPerson(ped.id)) continue;

      const at = this.world.track.toWorld(ped.s, ped.lateral, this.tmpSample);
      rig.root.position.set(at.x, at.y + ped.height + (this.scenery?.towns?.liftAt(ped.s, ped.lateral) ?? 0), at.z);

      if (ped.state === 'flying' || ped.state === 'down') {
        // Cartwheel through the air, then lie there.
        rig.root.rotation.set(ped.spin, at.heading, ped.spin * 0.6);
        rig.body.rotation.set(ped.state === 'down' ? Math.PI / 2 : 0, 0, 0);
        rig.body.position.y = ped.state === 'down' ? 0.25 : 0;
        continue;
      }

      rig.body.rotation.set(0, 0, 0);
      rig.body.position.y = 0;

      if (ped.state === 'walking' || ped.state === 'strolling') {
        // Crossers face across the road; walkers face along the pavement.
        rig.root.rotation.set(
          0,
          ped.state === 'strolling'
            ? at.heading + (ped.along > 0 ? 0 : Math.PI)
            : at.heading - ped.dir * Math.PI / 2,
          0,
        );
        // Integrated rather than read off the clock. A phase derived from
        // absolute time is only continuous while the rate never changes - the
        // moment it does, the argument jumps by however many radians have
        // accumulated and the legs snap to somewhere else entirely.
        rig.phase += dt * ped.speed * 4.5;
        // A hurried walk is a bigger walk, not merely a faster one.
        const stride = clamp(ped.speed / 2.1, 0.5, 1);
        // Offset per person so a crowd is not one body marching in eight places.
        applyWalk(rig, walkPose(rig.phase + ped.id, stride));
      } else {
        // Waiting or cheering: face the road, bounce, wave.
        rig.root.rotation.set(0, at.heading + (ped.lateral > 0 ? Math.PI / 2 : -Math.PI / 2), 0);
        applyWalk(rig, STANDING);
        if (ped.state === 'cheering') {
          const t = this.time * 6 + ped.timer;
          rig.root.position.y = at.y + Math.abs(Math.sin(t)) * 0.12;
          rig.armL.rotation.x = -2.2 + Math.sin(t) * 0.5;
          rig.armR.rotation.x = -2.2 + Math.cos(t) * 0.5;
          // Arms up means elbows nearly straight, or they read as folded.
          rig.forearmL.rotation.x = 0.1;
          rig.forearmR.rotation.x = 0.1;
        }
      }
    }
  }

  /**
   * Film the ride rather than follow it, for the menu to be in front of. Whatever is
   * there to help somebody ride is put away meanwhile.
   */
  setFilming(on: boolean): void {
    if (on === (this.director !== null)) return;
    this.director = on ? new Director() : null;
    this.camera.fov = CAM.baseFov * this.fovScale;
    this.shake.reset();
    this.post.cut();
  }

  /**
   * Leave the chase for the last look at whoever this screen belongs to, by how it ended
   * for them. Whatever is there to help somebody ride is put away, as it is for the
   * menu's film.
   */
  setEnding(how: EndReason | null): void {
    const kind = this.ending?.how ?? null;
    if (how === kind) return;
    const eye = this.camera.position.clone();
    this.ending = how && { how, shot: how === 'wasted' ? new Aftermath(eye) : how === 'busted' ? new Arrest(eye) : new Flag(eye) };
    this.blown = false;
    this.flung = 0;
    this.camera.fov = CAM.baseFov * this.fovScale;
    // A new shot, and not the end of the last one.
    if (how === 'busted') this.post.cut();
  }

  /** Where on the road whoever this screen belongs to has got to, on or off their bike. */
  whereabouts(): { s: number; lateral: number } {
    const { localRacer: me, track } = this.world;
    const body = this.crashes?.thrown(me, this.tmpVec);
    return body ? { ...locate(track, body.x, body.z, me.s) } : { s: me.s, lateral: me.lateral };
  }

  /** How far the last look has got, if there is one. */
  get endingStage(): Stage | null {
    return this.ending?.shot.stage ?? null;
  }

  /** How fast the world should be going by, for the film's sake. */
  get pace(): number {
    return this.ending?.shot.pace ?? 1;
  }

  private filmEnding({ how, shot }: { how: EndReason; shot: Ending }, dt: number): void {
    const me = this.world.localRacer;
    const { track } = this.world;
    const rider = this.riderRigs.get(me.id);
    const wreck = this.bikeRigs.get(me.id);
    if (!rider || !wreck) return;
    const { body, bike, cop } = this.cast;
    if (!this.crashes?.thrown(me, body)) rider.root.getWorldPosition(body);
    wreck.chassis.getWorldPosition(bike);
    const law = this.world.cop && this.bikeRigs.get(this.world.cop.id);
    if (law) law.chassis.getWorldPosition(cop);
    const { at, look } = shot.film({ body, bike, cop: law ? cop : null, isOpen: this.isOpen, ahead: this.ahead }, this.realTime);
    if (how === 'wasted') {
      this.exhausts.followBlaze(bike, dt);
      if (!this.blown && shot.seconds > AFTERMATH.blast) {
        this.blown = true;
        this.exhausts.blast(bike, this.particles);
        this.shake.add(0.8);
      }
    }
    // Something for the winner, off both ends of the banner.
    if (how === 'finished' && me.place === 1 && shot.seconds < 3 && shot.seconds > this.flung) {
      this.flung = shot.seconds + 0.11;
      for (const side of [-1, 1]) {
        const p = track.toWorld(this.world.raceDistance, side * (track.edgeAt(this.world.raceDistance, side) - 0.5), this.tmpSample);
        this.particles.sparks(this.tmpVec.set(p.x, p.y + 4.4, p.z), 26, [0xffc23d, 0xff6a2a, 0xffe9a8][Math.floor(Math.random() * 3)]);
      }
    }
    this.camera.position.copy(at).add(this.shake.offset(this.tmpVec));
    this.camera.lookAt(look);
    this.camera.rotateZ(this.shake.roll);
    this.camera.fov = damp(this.camera.fov, 46 * this.fovScale, 1.2, this.realTime);
    this.camera.updateProjectionMatrix();
    this.surround();
  }

  /** Whether there is only road here, and nothing to put a camera behind. */
  private readonly isOpen = (x: number, z: number): boolean => {
    const { track, localRacer } = this.world;
    const { s, lateral } = locate(track, x, z, localRacer.s);
    return lateral < track.limitAt(s, 1) - 0.3 && -lateral < track.limitAt(s, -1) - 0.3;
  };

  /** So far along the road from whoever this screen belongs to. */
  private readonly ahead = (along: number, across: number, up: number, out: THREE.Vector3): THREE.Vector3 => {
    const { track, localRacer: me } = this.world;
    const s = me.s + along;
    const p = track.toWorld(s, clamp(me.lateral + across, 0.4 - track.limitAt(s, -1), track.limitAt(s, 1) - 0.4), this.tmpSample);
    return out.set(p.x, p.y + up, p.z);
  };

  /** On to another scene of the menu's film, with nothing left over from the last. */
  beginScene(angles: readonly string[], weather: WeatherKind, hour: string): void {
    this.director?.begin(angles);
    const sky = askedHour() ?? skyAt(hour);
    if (weather !== this.weather || sky.key !== this.preset.key) this.setSky(underWeather(sky, weather), weather);
    this.exhausts.reset();
    this.burning = false;
    this.shake.reset();
    this.post.cut();
  }

  /** Which shot it is being filmed with. */
  get angle(): string | undefined {
    return this.director?.shot;
  }

  /** The tank of whoever is being filmed goes up. */
  explode(): void {
    const rig = this.bikeRigs.get(this.world.localRacer.id);
    if (!rig) return;
    rig.chassis.getWorldPosition(this.tmpVec);
    this.exhausts.followBlaze(this.tmpVec, 0);
    this.exhausts.blast(this.tmpVec, this.particles);
    this.burning = true;
  }

  private film(director: Director, dt: number): void {
    const p = this.world.localRacer;
    let { s, lateral } = this.crashes?.seen(p) ?? p;
    let height = p.hop;
    // Whoever has come off is what there is to look at, wherever they have got to.
    const body = this.crashes?.thrown(p, this.tmpVec);
    if (body) {
      ({ s, lateral } = locate(this.world.track, body.x, body.z, s));
      height = Math.max(0, body.y - this.world.track.sampleAt(s, this.tmpSample).y - 0.4);
    }
    if (this.burning) {
      const rig = this.bikeRigs.get(p.id);
      if (rig) this.exhausts.followBlaze(rig.chassis.getWorldPosition(this.tmpVec), dt);
    }
    const { at, look, fov, cut } = director.film({ s, lateral, speed: p.speed, height }, this.world.track, dt);
    if (cut) this.post.cut();
    this.camera.position.copy(at);
    this.camera.lookAt(look);
    this.camera.fov = fov * this.fovScale;
    this.camera.updateProjectionMatrix();
    // The menu has the left of a wide screen and the bottom of a tall one, so what is
    // being filmed goes in the rest. Slid across, not turned to: nothing leans.
    const [across, up] = this.camera.aspect >= WIDE ? [0.36, 0.04] : [0, 0.36];
    const { projectionMatrix, projectionMatrixInverse } = this.camera;
    projectionMatrix.elements[8] = -across;
    projectionMatrix.elements[9] = -up;
    projectionMatrixInverse.copy(projectionMatrix).invert();
    this.surround();
  }

  private updateCamera(dt: number, playerInput?: Readonly<RacerInput>): void {
    if (this.ending) {
      this.filmEnding(this.ending, dt);
      return;
    }
    if (this.director) {
      this.film(this.director, dt);
      return;
    }
    const world = this.world;
    const p = world.localRacer;
    // Where they are drawn, which after a crash is not quite where they are.
    const seen = this.crashes?.seen(p) ?? p;
    const track = world.track;
    const speedNorm = clamp(p.speed / BIKE.maxSpeed, 0, 1);

    const across = this.chase.follow(seen.lateral, track.curvatureAt(seen.s), dt);
    const down = this.downAnim.get(p.id) ?? 0;
    const back = CAM.back + speedNorm * CAM.backSpeedGain + down * 2.4;

    const behind = track.toWorld(seen.s - back, across, this.tmpSample);
    const height = CAM.height + down * 1.5;
    this.camera.position.set(behind.x, behind.y + height, behind.z);

    // Bias the look-at toward the middle of the road so the camera settles
    // rather than tracking every twitch. On a divided stretch the middle of
    // the ROAD is the island, though - biasing toward that swings the camera
    // off the carriageway and leaves the rider at the edge of frame. Aim at
    // the middle of the carriageway they are actually on.
    const lookMedian = track.medianAt(seen.s + CAM.lookAhead);
    // Faded in with the island rather than switched on by it. Testing
    // `median > 0` made this a step: one frame the aim point was the
    // centreline, the next it was half a carriageway to the side, and the
    // camera was thrown sideways at the mouth of every split - and again
    // where it closed. Over the first few metres of island the two blend.
    const opening = clamp(lookMedian / CAM.splitBlend, 0, 1);
    this.camSide = damp(this.camSide, Math.sign(seen.lateral || 1), CAM.sideRate, dt);
    const target = this.camSide * (lookMedian + track.halfWidth * 0.5) * opening;
    // Deliberately NOT damped on top of this. The ramp already makes the
    // target continuous, and the island itself opens over a hundred metres of
    // road - so the aim point is moving slowly on its own. Damping it as well
    // measured worse, not better: the camera spent the whole ramp catching up
    // and swung further per frame than it had any need to.
    const lookCentre = target;
    this.camLookCentre = target;
    const lookLateral = lookCentre + (seen.lateral - lookCentre) * 0.55;
    const ahead = track.toWorld(seen.s + CAM.lookAhead, lookLateral, this.tmpSample);
    this.tmpVec2.set(ahead.x, ahead.y + CAM.lookHeight, ahead.z);
    const bike = track.toWorld(seen.s, seen.lateral, this.tmpSample);
    keepInView(this.camera.position, this.tmpVec.set(bike.x, bike.y, bike.z), this.tmpVec2);

    const riding = p.state !== 'down';
    const boost = riding && isBoosting(p) ? 1 : 0;
    this.shake.ride(
      riding ? roughness(speedNorm, track.isOffRoad(p.lateral, p.s)) + boost * CAM.boostShake : 0, dt,
    );
    const shakeOffset = this.shake.offset(this.tmpVec);
    this.camera.position.add(shakeOffset);
    this.camera.lookAt(this.tmpVec2);
    // Over with them, a little: enough to feel it, and not enough to need to hold on.
    this.tilt = damp(this.tilt, riding && !this.steady ? p.lean * 0.13 : 0, 5, dt);
    this.camera.rotateZ(this.shake.roll - this.tilt);

    const targetFov =
      (CAM.baseFov + speedNorm * CAM.speedFov + boost * CAM.boostFov) * this.fovScale;
    this.camera.fov = damp(this.camera.fov, targetFov, 4, dt);
    this.camera.updateProjectionMatrix();

    this.surround();

    // Brake lights follow the player's actual input.
    const playerRig = this.bikeRigs.get(p.id);
    if (playerRig) {
      const braking = (playerInput?.brake ?? 0) > 0.1;
      playerRig.brakeLight.emissiveIntensity = braking ? 2.6 : 0.25;
    }
  }

  /** Bring round the camera what goes with it, and leave out what is too far off to see. */
  private surround(): void {
    // Sky and distant ridges ride along so they never gain parallax.
    this.sky.mesh.position.copy(this.camera.position);
    if (this.scenery) {
      this.scenery.mountains.position.set(this.camera.position.x, 0, this.camera.position.z);
      this.scenery.cull(this.camera.position.x, this.camera.position.z, this.cullRadius);
      this.road?.cull(this.camera.position.x, this.camera.position.z, this.cullRadius);
      this.features?.cull(this.camera.position.x, this.camera.position.z, this.cullRadius);
    }
  }

  private updateSun(): void {
    // Centred ahead of the player, since that is the way they are looking.
    const p = this.world.localRacer;
    const at = this.world.track.toWorld(p.s + SHADOW.reach * 0.6, p.lateral, this.tmpSample);
    const dir = this.preset.sunDir;
    // Never quite as low as it looks: a sun on the horizon throws shadows
    // longer than the map that holds them.
    this.toSun.set(dir[0], Math.max(dir[1], LOWEST_SUN), dir[2]).normalize().multiplyScalar(110);
    const texel = (SHADOW.reach * 2) / SHADOW.size;
    snapToTexels(
      this.tmpVec.set(at.x, at.y, at.z), this.tmpVec2.copy(this.toSun).normalize(), texel,
      this.sun.target.position,
    );
    this.sun.position.copy(this.sun.target.position).add(this.toSun);
    this.sun.target.updateMatrixWorld();
  }

  /** Rain, a wet road, spray off the wheels and lightning. */
  private updateWeather(dt: number): void {
    const { wet, rain, thunder } = WEATHERS[this.weather];
    this.soaking.wet.value = wet;
    wetness.value = wet;
    this.soaking.falling.value = rain;
    this.soaking.time.value = this.time;
    this.rain.update(this.camera.position, this.time, dt, this.land);
    const heard = this.lightning.update(dt, thunder);
    if (heard !== null) this.onThunder?.(heard);
    this.hemi.intensity = this.preset.ambientIntensity * (1 + this.lightning.flash * 7);

    if (wet < 0.9 || dt <= 0) return;
    // Every wheel at speed drags the road up behind it.
    const me = this.world.localRacer.s;
    for (const r of this.world.field) {
      if (r.state !== 'ride' || r.speed < 14 || Math.abs(r.s - me) > 60) continue;
      if (Math.random() < (r.speed / 70) * 0.9) this.particles.spray(this.worldPos(r, 0.12), r.speed);
    }
  }

  /** How hard it is raining, 0..1. */
  get rainfall(): number {
    return WEATHERS[this.weather].rain;
  }

  /** Called with the seconds until it is heard. */
  onThunder: ((delay: number) => void) | null = null;

  /** Somewhere on the tarmac just ahead, for a raindrop. */
  private readonly land: Landing = (out) => {
    const { track, localRacer } = this.world;
    const s = localRacer.s - 4 + Math.random() ** 1.5 * 34;
    const p = track.toWorld(s, (Math.random() * 2 - 1) * (track.edgeAt(s) + track.shoulder), this.tmpSample);
    out.set(p.x, p.y + 0.01, p.z);
  };

  /** Dust is lit by whatever is lighting everything else. */
  private lightParticles(): void {
    const { sun, sunIntensity, fog, fogDensity, ambient, night, headlights } = this.preset;
    this.particles.setLight(
      new THREE.Color(sun).multiplyScalar(sunIntensity * 0.4).add(new THREE.Color(ambient).multiplyScalar(0.5)),
      new THREE.Color(fog), fogDensity,
    );
    // Rain shows the sky behind it, and by night whatever is shining through it.
    const lit = new THREE.Color(0xfff0d8).multiplyScalar(night * (headlights - 1) * 0.02);
    this.rain.set(WEATHERS[this.weather].rain, new THREE.Color(this.preset.haze).multiplyScalar(1.6).add(lit));
  }

  /** Tell the blur about everything that is moving on its own account. */
  private listMovers(): void {
    const { movers } = this.post;
    const { track, field, traffic } = this.world;
    movers.begin();
    for (const r of field) {
      const root = this.bikeRigs.get(r.id)?.root;
      if (root?.visible) addMover(movers, r.id, root.position, 0.95, 1.5, track, r.s);
      const at = this.crashes?.thrown(r, this.tmpVec);
      if (at) movers.add(20_000 + r.id, at, 1.1, 0.7);
    }
    for (const car of traffic.cars) {
      const rig = this.carRigs.get(car.id);
      if (!rig?.root.visible) continue;
      // Round the far side of a roundabout, which is level, there is no road of ours under it.
      const far = car.dir === -1 && track.oncoming(car.s, car.lateral, this.tmpSample);
      // Room for the ends of a truck, which is twice as long as most of them.
      const radius = Math.hypot(rig.type.length / 2, 2.25);
      addMover(movers, 10_000 + car.id, rig.root.position, 1.2, radius, track, far ? null : car.s);
    }
    movers.end();
  }

  // ------------------------------------------------------------------ misc
  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.fovScale = fovScaleFor(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    const ratio = this.renderer.getPixelRatio();
    this.post.setSize(Math.floor(w * ratio), Math.floor(h * ratio));
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.lose);
    this.canvas.removeEventListener('webglcontextrestored', this.regain);
    this.teardownWorld();
    this.line.dispose();
    this.crashes?.dispose();
    this.particles.dispose();
    this.glare.dispose();
    this.exhausts.dispose();
    this.air.dispose();
    this.rain.dispose();
    this.sky.dispose();
    this.skyLight?.dispose();
    this.textures.dispose();
    this.town.dispose();
    this.models.dispose();
    for (const v of this.treeVariants) {
      v.geometry.dispose();
      v.texture.dispose();
    }
    for (const g of this.turf?.clumps ?? []) g.dispose();
    this.turf?.texture.dispose();
    for (const photo of this.skies.values()) photo.dispose();
    // Several plants to a stack, and sometimes one picture for two uses.
    const pictures = [...(this.plants?.values() ?? [])].flatMap((p) => Object.values(p.pictures) as THREE.Texture[]);
    for (const t of new Set(pictures)) t.dispose();
    this.post.dispose();
    disposeCarGeometry();
    this.renderer.dispose();
  }
}

const middle = new THREE.Vector3();
const under = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

/**
 * Tell the blur of something whose feet are at `at` and whose middle is `high` above
 * them, somewhere near `s` on the road if it is on ours. It is cut from the road and
 * not from its own underside, since in a crash that points any way at all.
 */
export function addMover(
  movers: MoverList, id: number, at: THREE.Vector3, high: number, radius: number, track: Track, s: number | null,
): void {
  middle.copy(at).setY(at.y + high);
  if (s === null) {
    movers.add(id, middle, radius, high);
    return;
  }
  const { x, z, heading } = track.sampleAt(s, under);
  // Knocked on up the road, or back down it, from where the race has it.
  const here = s + Math.sin(heading) * (x - at.x) + Math.cos(heading) * (z - at.z);
  // On the verge it may be lower than the road, and its feet are where it ends.
  const off = Math.max(0, at.y - track.sampleAt(here, under).y);
  movers.add(id, middle, radius, high + off, Math.tan(pitchAt(track, here)), heading);
}

/**
 * A card that has been taken away has nothing to say about a shader, not even that
 * there is nothing the matter with it, and three falls over the first time it asks.
 * That is in the middle of drawing, so whatever was being drawn is never put back as
 * it was: the shadows stay switched off, or the signs stay lifted out of the scene,
 * long after the graphics have come back.
 */
export function alwaysAnswer(gl: Pick<WebGL2RenderingContext, 'getProgramInfoLog' | 'getShaderInfoLog'>): void {
  const { getProgramInfoLog, getShaderInfoLog } = gl;
  gl.getProgramInfoLog = (program) => getProgramInfoLog.call(gl, program) ?? '';
  gl.getShaderInfoLog = (shader) => getShaderInfoLog.call(gl, shader) ?? '';
}

/** Let go of everything a group is made of, and where the copies of each thing stood. */
export function scrap(group: THREE.Object3D): void {
  group.traverse((o) => {
    const mesh = o as THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    if (!mesh.isMesh) return;
    if (mesh.isInstancedMesh) mesh.dispose();
    mesh.geometry.dispose();
    mesh.material.map?.dispose();
    mesh.material.dispose();
  });
}

/**
 * Write a walk pose onto a rig.
 *
 * Knees and elbows fold the opposite way to the joint above them, which is
 * the whole reason they are joints and not hinges: a knee that folded forward
 * would be a bird's.
 */
function applyWalk(rig: PedestrianRig, pose: WalkPose): void {
  rig.legL.rotation.x = pose.hipL;
  rig.legR.rotation.x = pose.hipR;
  rig.shinL.rotation.x = -pose.kneeL;
  rig.shinR.rotation.x = -pose.kneeR;
  rig.armL.rotation.x = pose.shoulderL;
  rig.armR.rotation.x = pose.shoulderR;
  rig.forearmL.rotation.x = pose.elbowL;
  rig.forearmR.rotation.x = pose.elbowR;
  rig.body.position.y = pose.bob;
  rig.body.rotation.x = pose.lean;
}
