// Data embedded in a generated viewer page. Coordinates are LDraw world coordinates unless stated.
import type { Mat3, Vec3 } from "../math.ts";
import type { Language } from "../settings.ts";

export interface Chunk {
  colour: number | null; // LDraw colour code, null for the instance's own colour
  vertices: number;
  indices: number;
}

export interface Shape {
  id: string; // BrickLink ID
  body: number; // index into the part's bodies, 0 for a part without bodies
  name: string; // in the model's language
  chunks: Chunk[];
  lines: number; // edge line vertices
} // of a part bent between others without chunks and lines: its strand shows it

export interface Instance {
  key: string; // the part's key, or for a further body of a split part its body id
  of: number | null; // for a further body, the instance of its part's body 0; null otherwise
  shape: number;
  colour: number;
  rotation: Mat3;
  position: Vec3;
}

export interface PartLine {
  shape: number;
  colour: number;
  count: number;
}

export interface Assembly {
  parts: number[]; // instance indices
  title: string | null; // the submodel's title, in the model's language
}

export interface ViewerStep {
  text: string;
  bag?: number; // the numbered bag of an order that is opened at this step
  assembly: number | null; // the assembly being built, null in the main model
  assemblyStep: [number, number] | null; // position within the assembly, one-based
  earlier: number[]; // instance indices already standing in this scope
  own: number[]; // instances added singly in this step
  placed: number[]; // assemblies set into this scope in this step
  current: number[]; // own plus every instance of `placed`
  flyFrom: (Vec3 | null)[]; // parallel to `current`: start offset from the final position, null when no direction is derivable
  lines: PartLine[]; // the instances of `own`, grouped
  view: Vec3; // unit direction towards the camera, display coordinates (Y up)
  strands: number[]; // indices into ViewerData.strands standing in this step
  ownStrands: number[]; // the strands this step adds singly
}

export interface ViewerStrand {
  colour: number;
  points: Vec3[];
  start: number | null; // instance index of the part it starts at
  shape?: number; // of one that is a part bent between others: its name and number, and for one cut to length its length
  round?: number; // of one that runs round two parts and back: instance index of the second
}

// What moves as one while a driver runs. It stands at (the pose of `on`, or its path at the driver's position) · its turn, seen from the train's ground.
export interface MotionBody {
  parts: number[]; // instance indices, with the parts hung on its strands
  strands: number[]; // indices into ViewerData.strands: those that follow it
  on: number | null; // index of an earlier body that carries it; null: the side the driver stands on, as for every body with a path
  turn: { point: Vec3; axis: Vec3; per: number } | null; // degrees about the built line per unit of the driver
  path: { centre: Vec3; frames: number[][] } | null; // per position of MotionTrain.at: quaternion x y z w, then where `centre` stands
}

export interface MotionReel {
  body: number; // index into the train's bodies: the drum the strand is wound on
  strand: number; // index into ViewerData.strands
  parts: number[]; // instance indices of the parts hung on the strand
  payout: number; // LDU of free length per unit of the driver, signed
  from: Vec3; // the strand's last segment, as built
  to: Vec3;
  min: number; // least length of the last segment: the hung parts' top meets its first point
  max: number | null; // greatest length of the last segment: the hung parts or the strand's end meet the table; null when nothing limits it
}

// What a motor, a hand or a joint that moves by itself drives. Positions are the driver's from the built pose, in its unit.
export interface MotionTrain {
  driver: number; // instance index of the motor, of the part a hand turns or pushes, or of the part whose halves move by themselves
  hand: boolean;
  name: string | null; // its function, in the model's language
  noLoadRpm: number; // 0 for what no motor drives
  unit: "degrees" | "LDU"; // LDU: a hand pushes it along its axles, or its halves move by themselves
  travel: [number, number] | null; // low and high; null: it turns continuously
  locked: boolean;
  at: number[]; // positions of the paths, rising; empty without a path
  period: number | null; // after which the paths repeat, for a driver that turns continuously
  bodies: MotionBody[]; // a body after the one that carries it
  shafts: { body: number; rpm: number; ratio: number; terminal: boolean }[]; // rpm without load, 0 without a motor; ratio: turns of the driver per turn
  stroke: { mm: number; mmPerSecond: number; seconds: number } | null; // of the first actuator, whole
  reels: MotionReel[];
  ground: number | null; // index into the bodies: the one holding the table, which stays still while the rest turns against it; null when the parts the train does not move hold it
}

export interface ColourDef {
  value: string; // #rrggbb
  edge: string; // #rrggbb
}

export interface ViewerData {
  id: string; // the model's folder name, which keys the viewer's remembered step and ticks
  name: string;
  language: Language; // of the step text, the page and the part names
  colours: Record<string, ColourDef>;
  shapes: Shape[];
  instances: Instance[];
  assemblies: Assembly[];
  steps: ViewerStep[];
  strands: ViewerStrand[];
  totals: PartLine[];
  trains: MotionTrain[];
  heroView: Vec3 | null; // the model's `view` export: direction from the model towards the hero camera, display coordinates (Y up); null for HERO_VIEW
}
