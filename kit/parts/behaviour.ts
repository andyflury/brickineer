// Part behaviour the app's code interprets, applied by `brickineer catalog build` on top of each part's data from the library's catalog snapshot.
import type { PartLogic } from "@brickineer/engine/catalog/types.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";

// What a pneumatic part does with air, by the names of the connectors a hose goes on. bore: the radius of the tube its piston runs in, LDU.
type Air =
  | { ports: [retracting: string, extending: string]; bore: number } // of a cylinder: which way air into each moves its rod
  | { pumps: { bore: number; stroke?: number } } // stroke: LDU, of a pump without a slide
  | { valve: { inlet: string; outlets: [string, string] } } // its lever joins the inlet to one outlet, to the other or to none
  | { joins: "tank" | "hoses" }; // every hose on it is one with the others: a tank, or a piece that does nothing else

// The groove round a pulley in which a belt runs.
interface Groove {
  at: Vec3; // middle of the circle at its bottom, part coordinates
  axis: Vec3; // unit, square to the plane of that circle
  radius: number; // of that circle, LDU
  note: string;
}

// The knobs of a knob wheel, which stand round its bore.
export interface Knobs {
  at: Vec3[]; // middle of each, part coordinates
  reach: number; // LDU from the wheel's axis to the outermost point of a knob
  note: string;
}

// A cam: the connectors it may turn on. Its outline is computed from its drawing.
interface Cam {
  bores: string[];
}

// What a part does that the kit alone reads and no catalog carries.
interface KitLogic {
  air?: Air;
  groove?: Groove;
  knobs?: Knobs;
  cam?: Cam;
}

// Internal piston rods use axle-hole primitives that are not connectors.
export const EVIDENCE_EXEMPT = new Set(["73129", "76138", "76537", "89953", "89954"]);

export const OVERRIDES: Record<string, PartLogic & KitLogic> = {
  // Motors. The connector their output is on.
  "58120c01": { motor: { output: "axlehole0" } },
  "99499c01": { motor: { output: "axlehole0" } },
  "58121c01": { motor: { output: "axlehole0" } },
  "99498c01": { motor: { output: "axlehole0" } },

  // Tread and chain. Pitch is the clip-to-bar spacing in the snap data.
  "3711": { tread: { kind: "chain", pitchLdu: 16, note: "Clip at the open end snaps onto the bar of the next link" } },
  "3873": { tread: { kind: "tread", pitchLdu: 16, note: "Shares the 3711 clip and bar" } },
  "57518": { tread: { kind: "tread", pitchLdu: 30, note: "Runs on sprockets 57519 and 57520" } },

  // Sprockets. Teeth are the distinct notch orientations in the LDraw subfile references.
  "57519": { sprocket: { teeth: 10, outerDiameterMm: 40.4, note: "Ten notch orientations in the LDraw subfile matrices, ten rim notches in the render. Notch connectors are measured: bottom radius 44.5 LDU, phase 18 degrees, seat radius 48.54 LDU for 30 LDU pitch" } },
  "57520": { sprocket: { teeth: 6, outerDiameterMm: 25.4, note: "Six notch orientations in the LDraw subfile matrices. Notch connectors are measured: bottom radius 26 LDU, phase 30 degrees, seat radius 30 LDU for 30 LDU pitch" } },

  // Spur gears that also seat chain 3711: one notch every second tooth gap, seat length the 3711 bar length. Sprocket teeth count the seats.
  "4019": { sprocket: { teeth: 8, outerDiameterMm: 17.3, note: "Chain 3711 seats in every second tooth gap. Notch connectors are measured on the LDraw mesh: outer radius 21.66 LDU, gap bottom radius 17 LDU, gap centre phase 11.25 degrees, seat radius 20.9 LDU for 16 LDU pitch, 0.9 LDU outside the 20 LDU pitch radius" } },
  "x187": { sprocket: { teeth: 12, outerDiameterMm: 25.9, note: "Chain 3711 seats in every second tooth gap. Notch connectors are measured on the LDraw mesh of 3648b: outer radius 32.4 LDU, gap bottom radius 27 LDU, gap centre phase 7.5 degrees, seat radius 30.91 LDU for 16 LDU pitch, 0.91 LDU outside the 30 LDU pitch radius" } },
  "3649": { sprocket: { teeth: 20, outerDiameterMm: 41.9, note: "Chain 3711 seats in every second tooth gap. Notch connectors are measured on the LDraw mesh: outer radius 52.36 LDU, gap bottom radius 46.9 LDU, gap centre phase 4.5 degrees, seat radius 51.14 LDU for 16 LDU pitch, 1.14 LDU outside the 50 LDU pitch radius" } },

  // Gears the title does not fully describe. A rack's row is its pitch line, measured on the LDraw mesh.
  "3743": { gear: { teeth: 10, type: "rack", rack: { at: [0, -3.5, 0], along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 80 } } },
  "87761": { gear: { teeth: 8, type: "rack", rack: { at: [0, -5, 0], along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 64 } } },
  "64781": { gear: { teeth: 22, type: "rack", rack: { at: [0, -5, 0], along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 176 } } },
  "18942": { gear: { teeth: 32, type: "rack", rack: { at: [12, -25, 0], along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 256 } } },
  "6592": { gear: { teeth: 20, type: "rack", rack: { at: [0, -2, 0], along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 160 } } },
  "6574": { gear: { teeth: 6, type: "rack", rack: { at: [0, -3.5, 0], along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 48 } } },
  "48452cx1": {
    gear: { teeth: 56, type: "spur", turnsOn: "cyl1", centre: [0, -20.5, 0] },
    joint: { kind: "turntable", bodies: ["cyl0", "cyl1"], note: "48168 top rotates on 48452 base around the shared cylinder; outer teeth are on 48168, a band from y -26 to -15 at radius 68.5" },
  },
  "18938": { gear: { teeth: 60, type: "spur", turnsOn: "cyl0", centre: [0, 0, 0] } },
  "99010": { gear: { teeth: 28, type: "spur", turnsOn: "cyl0", centre: [0, 0, 0] } },

  // Joints.
  "9244c01": { joint: { kind: "universal", bodies: ["axlehole0", "axlehole1"], note: "Two axle holes articulate about the origin, on the X and Y pivots of group uniJnt" } },
  "9244ac01": { joint: { kind: "universal", bodies: ["axlehole0", "axlehole1"], note: "Two axle holes articulate about the origin, on the X and Y pivots of group uniJnt" } },
  "62520c01": {
    joint: { kind: "universal", bodies: ["axlehole0", "axlehole1"], note: "Two axle holes articulate about the origin, on the X and Y pivots of group uniJnt. In the LDraw mesh the yokes touch from 52 to 53 degrees on in the worst direction, and official-set files bend it by up to 42; the bend limit is that of the real part" },
  },
  "61927c01": {
    joint: { kind: "slide", bodies: ["cyl1", "cyl2"], poses: ["61927-f1", "61927-f2"], note: "The piston assembly 62274c01 slides out of the body 62271c01 along the shared cylinder group linAct2; the input bush 47157 turns in the body" },
    actuator: { input: "axlehole0" },
  },
  "92693c01": {
    joint: { kind: "slide", bodies: ["cyl0", "cyl1"], poses: ["92693c01-f1", "92693c01-f2"], note: "The piston 92696 slides out of the body 92693c01 along the shared cylinder group linAct1; the axle 92695 turns in the body" },
    actuator: { input: "axle0" },
  },
  "40918c01": {
    joint: { kind: "slide", bodies: ["axlehole2", "axlehole1"], poses: ["40918-f1", "40918-f2"], note: "The rod 62274c02 slides out of the body u9487c01, both as LDraw's two files of the part place them; the input bush 47157 turns in the body" },
    actuator: { input: "axlehole0" },
  },
  "731c04": { joint: { kind: "spring", bodies: ["hole0", "hole1"], travel: 15, note: "End holes 110 LDU apart at rest. The cylinder 4255 and rod 4254 of 731c05; official-set files hold the holes down to 96.0 apart with its own coil 22977" } },
  "731c05": { joint: { kind: "spring", bodies: ["hole0", "hole1"], travel: 15, note: "End holes 110 LDU apart at rest. In the LDraw mesh the rod's hook meets the end of its slot at 20 LDU; official-set files hold the holes down to 96.0 apart, read on 731c04 with coil 22977 in set 42129, which has the same cylinder and rod. The height of the closed coil is not in the mesh" } },
  "731c06": { joint: { kind: "spring", bodies: ["hole0", "hole1"], travel: 15, note: "End holes 110 LDU apart at rest. The cylinder 4255 and rod 4254 of 731c05, and so its travel; the file of set 42043 holds the holes 100.0 apart with a drawn coil it names soft. LDraw titles the mapped 76138 Stiff, BrickLink says Soft Spring" } },
  "731c07": { joint: { kind: "spring", bodies: ["hole0", "hole1"], travel: 15, note: "End holes 110 LDU apart at rest. The cylinder 4255 and rod 4254 of 731c05, and so its travel, which for this part rests on the LDraw mesh alone" } },
  "731c08": { joint: { kind: "spring", bodies: ["hole0", "hole1"], travel: 15, note: "End holes 110 LDU apart at rest. The cylinder 4255 and rod 4254 of 731c05, and so its travel, which for this part rests on the LDraw mesh alone" } },
  "4273a": { joint: { kind: "toggle", note: "Toothed faces hold discrete angles. Step angle not established" } },
  "4273b": { joint: { kind: "toggle", note: "Toothed faces hold discrete angles. Step angle not established" } },

  // Pneumatics. A cylinder's port at its foot pushes the rod out, the one at the rod's end pulls it in. Of a switch's three outlets in a row the middle one takes the air in. Bores and the stroke of 2797c02 are measured on the LDraw meshes of the gaskets 2806, u9338 and 70834, the tubes and the two poses.
  "19475c01": {
    joint: { kind: "slide", bodies: ["cyl0", "hole0"], poses: ["19475-f1", "19475-f2"], note: "The rod 2944c01 slides out of the cylinder 2947bc01, both as LDraw's two files of the part place them" },
    air: { ports: ["bar0", "bar1"], bore: 8 },
  },
  "2793c01": {
    joint: { kind: "slide", bodies: ["antistud0", "hole1"], poses: ["2793c01-f1", "2793c01-f2"], note: "The rod 2796c01 slides out of the cylinder 2793c03, both as LDraw's two files of the part place them" },
    air: { ports: ["bar0", "bar1"], bore: 15 },
  },
  "47224c01": {
    joint: { kind: "slide", bodies: ["antistud0", "hole1"], poses: ["47224c01-f1", "47224c01-f2"], note: "The rod 2796c01 slides out of the cylinder 47224 and its cap 2795, all as LDraw's two files of the part place them" },
    air: { ports: ["bar0", "bar1"], bore: 15 },
  },
  "19482c01": {
    joint: { kind: "slide", bodies: ["cyl0", "hole0"], poses: ["19482-f1", "19482-f2"], note: "The rod 2944c02 slides out of the cylinder 2943bc01, both as LDraw's two files of the part place them" },
    air: { pumps: { bore: 8 } },
  },
  "2797c02": { air: { pumps: { bore: 15, stroke: 60 } } },
  "4694c01": { air: { valve: { inlet: "bar2", outlets: ["bar1", "bar3"] } } },
  "4694bc01": { air: { valve: { inlet: "bar1", outlets: ["bar0", "bar2"] } } },
  "4694cc01": { air: { valve: { inlet: "bar1", outlets: ["bar0", "bar2"] } } },
  "bb0874": { air: { valve: { inlet: "bar1", outlets: ["bar0", "bar2"] } } },
  "67c01": { air: { joins: "tank" } },
  "4697b": { air: { joins: "hoses" } },
  "99021": { air: { joins: "hoses" } },

  // Pulleys and knob wheels, measured on the LDraw mesh.
  "4185": { groove: { at: [0, 0, 0], axis: [0, 0, 1], radius: 27.5, note: "The groove's flat bottom, 3.25 LDU wide, below a rim of 30 LDU" } },
  "3736": { groove: { at: [0, 0, 0], axis: [0, 0, 1], radius: 42.5, note: "The bottom of a groove with sloped sides, whose edges stand at 46.7 LDU, 5 LDU apart" } },
  "32072": { knobs: { at: [[22, 0, 0], [0, 22, 0], [-22, 0, 0], [0, -22, 0]], reach: 30, note: "Round knobs of 8 LDU radius, 14 LDU wide along the bore" } },
  "5405": { knobs: { at: [[15.556, 15.556, 0], [-15.556, 15.556, 0], [-15.556, -15.556, 0], [15.556, -15.556, 0]], reach: 30, note: "Round knobs of 8 LDU radius, 14 LDU wide along the bore, half a quarter turn from those of 32072 on the same axle" } },

  // A cam, any of whose holes may sit on its shaft.
  "6575": { cam: { bores: ["axlehole0", "axlehole1", "axlehole2", "axlehole3"] } },

  // Constant-velocity joints. The ref of a ball and of a cup is square to the pins or ribs of the one and the slots of the other.
  "32494": {
    connectors: { remove: [{ type: "generic", near: [0, 0, 0] }], add: [{ type: "cv-ball", base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "M", through: true, secs: "", group: "cv4.8" }] },
  },
  "92909": { connectors: { remove: [{ type: "generic", near: [0, 0, 30] }], add: [{ type: "cv-cup", base: [0, 0, 30], mid: [0, 0, 30], axis: [0, 0, 1], ref: [0, 1, 0], length: 0, gender: "F", through: true, secs: "", group: "cv4.8" }] } },
  "92906": { connectors: { remove: [{ type: "generic", near: [0, 0, 0] }], add: [{ type: "cv-cup", base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "F", through: true, secs: "", group: "cv4.8" }] } },

  "35189": { connectors: { add: [{ type: "cv-cup", base: [0, 0, 30], mid: [0, 0, 30], axis: [0, 0, 1], ref: [0, 1, 0], length: 0, gender: "F", through: true, secs: "", group: "cv4.8" }] } },
  "52731": {
    connectors: { add: [{ type: "cv-ball", base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "M", through: true, secs: "", group: "cv8" }] },
  },
  "77590": { connectors: { remove: [{ type: "generic", near: [0, 0, 0] }], add: [{ type: "cv-ball", base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "M", through: true, secs: "", group: "cv8" }] } },
  "52730": { connectors: { add: [{ type: "cv-cup", base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "F", through: true, secs: "", group: "cv8" }] } },
  "4192": { connectors: { add: [{ type: "cv-cup", base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "F", through: true, secs: "", group: "cv8" }] } },

  // Driving ring, catch, clutch and differential. Dogs and groove are measured on the LDraw mesh.
  "6539": {
    ring: {
      dogs: [{ face: [0, 0, 20], axis: [0, 0, 1] }, { face: [0, 0, -20], axis: [0, 0, -1] }],
      groove: { at: [0, 0, 0], axis: [0, 0, 1], inner: 13, outer: 20, width: 10 },
      detents: [-10, 0, 10],
      note: "The ridges of joiners 6538a and 6538b hold the ring at -10, 0 and 10 LDU from their middle",
    },
  },
  "18947": {
    ring: {
      dogs: [{ face: [0, 0, 28], axis: [0, 0, 1] }, { face: [0, 0, -28], axis: [0, 0, -1] }],
      groove: { at: [0, 0, 0], axis: [0, 0, 1], inner: 12, outer: 18, width: 10 },
      detents: [-10, 0, 10],
      note: "The ridges of joiner 18948 hold the ring at -10, 0 and 10 LDU from its middle in the LDraw mesh. Official-set files draw it in the middle of 18948 and 0 or 10 from the middle of the smooth joiner 26287, its clutch gears 40 from there",
    },
  },
  "6641": { catch: { tips: [[0, 0, -43]], note: "The tip rides in the groove of ring 6539 or 18947" } },
  "35188": { catch: { tips: [[24.6, 0, 0], [0, 24.6, 10], [-24.6, 0, 0], [0, -24.6, -10]], note: "Four lobes a quarter turn apart, at 0, 10, 0 and -10 along the bore; the one that points to ring 18947 rides in its groove, the ring's axis running beside the bore 40 LDU from it. That a turn of the catch moves the ring is not modelled" } },
  "6542b": { clutch: { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 11 }], note: "Round bore spins freely on an axle until a driving ring engages the clutch face" } },
  "6542a": { clutch: { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 11 }], note: "Round bore spins freely on an axle until a driving ring engages the clutch face" } },
  "18946": { clutch: { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 8 }, { face: [0, 0, -10], axis: [0, 0, -1], depth: 8 }], note: "Dogs on both faces. Ring 18947 slid 10 LDU towards a gear 40 LDU away ends on the bottom of its cavity in the LDraw mesh, its dogs 8 LDU inside" } },
  "35185": { clutch: { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 8 }, { face: [0, 0, -10], axis: [0, 0, -1], depth: 8 }], note: "Dogs on both faces. Ring 18947 slid 10 LDU towards a gear 40 LDU away ends on the bottom of its cavity in the LDraw mesh, its dogs 8 LDU inside" } },
  "2471": { clutch: { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 8 }, { face: [0, 0, -10], axis: [0, 0, -1], depth: 8 }], note: "Dogs on both faces, each in a cavity 8 LDU deep in the LDraw mesh" } },
  "81346": { clutch: { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 8 }, { face: [0, 0, -10], axis: [0, 0, -1], depth: 8 }], note: "Dogs on both faces, each in a cavity 8 LDU deep in the LDraw mesh" } },
  "3590": { gear: { teeth: 12, type: "spur", centre: [0, 0, 0] }, clutch: { freeSpin: true, dogs: [{ face: [0, 0, 30], axis: [0, 0, 1], depth: 11 }], note: "Dogs on the face of the long side alone, in a cavity 17 LDU deep in the LDraw mesh, which the wide collar of ring 18947 enters 11 LDU" } },
  "6573": {
    gear: { teeth: 24, type: "spur", turnsOn: "hole1", centre: [0, 0, 30] },
    differential: {
      housing: "6573",
      ringGears: [{ teeth: 24, type: "spur", turnsOn: "hole1", centre: [0, 0, 30] }, { teeth: 16, type: "spur", turnsOn: "hole0", centre: [0, 0, -30] }],
      note: "Internal bevel gears are separate 6589 parts, one of them on the spindle",
    },
    connectors: {
      remove: [{ type: "bar", near: [0, 16, 0] }],
      add: [{ type: "spindle", base: [0, 20, 0], mid: [0, 16, 0], axis: [0, -1, 0], ref: [1, 0, 0], length: 8, gender: "M", through: false, secs: "R 4 8", group: null }],
    },
  },
  "62821b": {
    gear: { teeth: 28, type: "bevel", turnsOn: "hole1", centre: [0, 0, 25] },
    differential: { housing: "62821", ringGears: [{ teeth: 28, type: "bevel", turnsOn: "hole1", centre: [0, 0, 25] }], note: "Internal bevel gears are separate 6589 parts, one of them on the spindle" },
    connectors: {
      remove: [{ type: "bar", near: [0, -15, 0] }],
      add: [{ type: "spindle", base: [0, -20, 0], mid: [0, -15, 0], axis: [0, 1, 0], ref: [1, 0, 0], length: 10, gender: "M", through: false, secs: "R 3 10", group: null }],
    },
  },
  "65414": { differential: { housing: "65414", ringGears: [], note: "Casing for five internal gears; the ring gear is on the mating part of group diffHouse" } },
};
