// Where a rider and a motorcycle touch.
//
// Measured off the finished bike (tools/models prints them) in the space of its
// chassis: +Y up from the road, -Z forward, the middle of the wheelbase at zero.
// The rider is posed to these and the plain fallback bike is built to them, so
// hands are on bars and boots on pegs whichever of the two has loaded.

import * as THREE from 'three';

/** The rider's hip joints when sat down: a hand's breadth above the dip in the seat. */
export const SEAT = new THREE.Vector3(0, 0.925, 0.3);
/** Middle of the right-hand grip. */
export const GRIP = new THREE.Vector3(0.302, 1.137, -0.245);
/** Middle of the right-hand footpeg. */
export const PEG = new THREE.Vector3(0.195, 0.305, 0.12);
/** A point on the line the front end steers about, and how far that is laid back. */
export const HEADSTOCK = new THREE.Vector3(0, 0.93, -0.425);
export const RAKE = 0.536;
export const FRONT_AXLE = new THREE.Vector3(0, 0.302, -0.769);
export const REAR_AXLE = new THREE.Vector3(0, 0.302, 0.768);

/** The line steered about, pointing up. */
export const STEER_AXIS = new THREE.Vector3(0, Math.cos(RAKE), Math.sin(RAKE));

/** Metres the forks give, and how far the frame tips over the back wheel as they do. */
export const FORK_TRAVEL = 0.06;
export const NOSE_DOWN = FORK_TRAVEL / (REAR_AXLE.z - FRONT_AXLE.z);
