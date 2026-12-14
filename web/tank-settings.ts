/** Approved starting balance. Geometry/map data and fixed five-second stun stay outside tuning. */
export const TANK_RULES = { maxHp: 100, waves: 3 } as const;
/** Continental R975 radial: idle and governed crank speed (rpm), firing order
 * per crank turn. Shared by the engine sound and the driver's tachometer. */
export const ENGINE = { idle: 1050, governed: 2400, order: 4.5 } as const;
export const REPAIR_RULES = {
  hpPerSecond: 2,
  damageWait: 3,
  calibrationMinWork: 3,
  calibrationWorkRange: 3,
  calibrationDuration: 2,
  calibrationWidth: 0.25,
  perfectWidth: 0.06,
  successHp: 1,
  perfectHp: 3,
  failureWait: 2,
  stoppedSpeed: 0.01,
  stoppedTurnRate: 0.01,
} as const;
export const DRIVING = {
  reverse: 3,
  forward: 6,
  acceleration: 2.6,
  coast: 3.5,
  turnRate: 0.65,
  turnAcceleration: 1.4,
} as const;
export const AIMING = {
  rampSeconds: 0.5,
  maxYawRate: 0.85,
  maxPitchRate: 0.5,
  minPitch: -0.18,
  maxPitch: 0.5,
  /** Gunner's head (A/D): turns the view only, never the turret. Radians. */
  lookMax: 1.75,
  lookRate: 1.9,
  /** Released, the head swings back to the sight. Radians per second. */
  lookReturn: 2.8,
} as const;
export const MG_AIMING = {
  yawSpeed: 0.8,
  pitchSpeed: 0.6,
  minPitch: -0.6,
  maxPitch: 0.8,
  /**
   * The roof pintle traverses 270°: this far either side of the turret's
   * front, radians. The quarter straight back is dead ground for it; to fire
   * there the loader would have to stand forward on the turret roof among
   * the hatches.
   */
  arc: (Math.PI * 3) / 4,
} as const;
export const JAM_RULES = {
  chance: 0.25,
  progress: 0.4,
  width: 0.24,
  speed: 0.65,
  retry: 1,
  zoneStart: 0.12,
  zoneSpan: 0.52,
} as const;
export const WEAPON_TIMING = { load: 3, eject: 0.8 } as const;
export const SHELL_DAMAGE = {
  he: { direct: 100, radius: 5, splash: 60 },
  ap: { direct: 180, radius: 0, splash: 0 },
  smoke: { direct: 0, radius: 0, splash: 0 },
} as const;
/**
 * 75 mm M3 muzzle velocities (m/s): M61 APC 619, M48 HE 463, M89 smoke 259.
 * At these speeds a shell drops only centimetres across this field, as it
 * would for a real crew; only the slow smoke round arcs visibly.
 */
export const BALLISTICS = {
  speed: { he: 463, ap: 619, smoke: 259 },
  gravity: 9.81,
  lifetime: 5,
} as const;
/**
 * Driver's bow machine gun (.30 cal M1919 in the hull ball mount), laid with
 * the arrow keys; against armour it is little more than noise.
 */
export const BOW_MG = {
  interval: 0.12,
  damage: 0.05,
  range: 90,
  burst: 6,
  cooldown: 3,
  cooling: 0.35,
  /** Hull-local mount: right of centre, at the front glacis. */
  mount: { right: 0.62, forward: 2.35, height: 1.55 },
  /**
   * How far the ball mount swings from straight ahead, radians, relative to
   * the hull: a little inside what the driver's slit shows (DRIVER_VIEW, 42°
   * either side and 12° up and down), so wherever it points he can see.
   */
  traverse: (36 * Math.PI) / 180,
  elevation: (10 * Math.PI) / 180,
  /** Radians per second while an arrow key is held. */
  yawSpeed: 0.8,
  pitchSpeed: 0.45,
} as const;
/**
 * Loader's M2HB .50 cal: ~420 rounds/min, the cadence of the crew's own
 * range recording (0.143 s between rounds), which voices it round by round.
 */
export const MG_RULES = {
  burst: 5,
  cooldown: 3,
  cooling: 0.3,
  interval: 0.143,
  beltCapacity: 36,
  reload: 1.35,
  damage: 1.45,
  range: 100,
} as const;
/**
 * How the loader changes the M2's belt, in seconds from the start of the
 * host's reload: his left hand goes down to the ammunition can, draws the
 * new belt's first round up into the feedway, slams the feed cover and racks
 * the retracting slide once (the first pull of public/audio/mg-charge.mp3).
 * Presentation only; MG_RULES.reload alone decides when the gun fires again.
 */
export const MG_RELOAD_MOTION = (() => {
  const pull = Math.max(0.55, MG_RULES.reload - 0.5);
  return {
    /** His hand is at the can and takes the belt's first round. */
    grab: 0.18,
    /** That round is in the feedway. */
    lift: pull - 0.23,
    /** The feed cover is slammed shut on it. */
    cover: pull - 0.19,
    /** The slide pulled, held back, let go. */
    pull,
    back: pull + 0.18,
    release: pull + 0.32,
    /** His hand is back on the grip. */
    done: pull + 0.7,
  };
})();
export const SMOKE_SECONDS = 8;
export const SMOKE_RADIUS = 5;
export const LAST_SEEN_SECONDS = 2.5;
/** Crew memory is separate from the enemy AI's last-seen player position. */
export const TEAM_INTEL_SECONDS = 5;
export const ENEMY_RULES = {
  hp: { panzer: 200, tiger: 360 },
  speed: { panzer: 1.25, tiger: 0.9 },
  turn: { panzer: 0.7, tiger: 0.45 },
  damage: { panzer: 6, tiger: 10 },
  cooldown: { panzer: 7, tiger: 9 },
  searchFrequency: 0.8,
  searchAmplitude: 0.6,
  searchStop: 6,
  fightingStop: 11,
  fireRange: 34,
  alignment: 0.06,
  warning: 1.6,
  projectileSpeed: 23,
  projectileLifetime: 5,
  waveCooldownReduction: 0.15,
  spawnGrace: 12,
  initialTigerGrace: 18,
  /**
   * How the enemy crews fight (web/tank-enemies.ts). They lead a moving
   * target by where it will be when the shell arrives and keep tracking it
   * through the warning at `warningTrack` of their traverse; later waves fan
   * out `flankSpread` radians apart to come at us from several sides; after
   * firing they reverse behind cover they can reach before reloading
   * (leaving `leaveCover` s early to be ready to fire as they emerge), or
   * shift `relocate` metres sideways; once our loaded gun has been laid on
   * them (within `threatCone`) for `notice` s, or after a hit, they sidestep
   * `dodge.distance`
   * metres at `dodge.pace` times their speed, then not again for
   * `dodge.rest` s. Two crews do not let their shots land within
   * `stagger` s of each other; each round strays up to `aimError` radians.
   */
  tactics: {
    warningTrack: 0.5,
    flankSpread: 0.65,
    engage: { panzer: 11, tiger: 13 },
    hideMargin: 2.5,
    leaveCover: 2,
    relocate: 4,
    threatCone: 0.09,
    notice: 0.6,
    dodge: { distance: 3.5, pace: 1.35, seconds: 1.6, rest: 2.5 },
    stagger: 0.7,
    aimError: 0.012,
  },
} as const;
/** Recovery is real wall time; transport timings are not gameplay balance. */
export const RECONNECT_GRACE_MS = 60_000;
export const TRANSPORT = {
  open: 18_000,
  handshake: 10_000,
  retry: 650,
  heartbeat: 1_000,
  stale: 6_500,
  snapshot: 50,
} as const;

/** Presentation lifetime on the shared gameplay clock; these cues do not affect damage. */
export const FIRING_FEEDBACK = { cannon: 0.18, machineGun: 0.07 } as const;

/** AI cooperation and local pacing only; formal combat timings stay above. */
export const PRACTICE_RULES = {
  stepSeconds: 0.025,
  observerAspect: 16 / 9,
  driverStopDistance: 10,
  searchArrival: 2,
  /** The occupation driver parks within this fraction of the objective radius. */
  objectiveHold: 0.4,
  steeringDamping: 0.25,
  steeringTolerance: 0.06,
  driveAlignment: 0.2,
  escapeArrival: 0.3,
  aimDamping: 0.3,
  aimTolerance: 0.025,
  fireYawTolerance: 0.07,
  firePitchTolerance: 0.06,
  fireRateTolerance: 0.15,
  firingWarning: 1.2,
  jamTolerance: 0.025,
  calibrationTolerance: 0.015,
} as const;
