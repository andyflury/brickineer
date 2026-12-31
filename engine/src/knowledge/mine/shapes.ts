// What the miner and the kit's recognisers hand each other: a set's bodies and shafts, the mechanisms named in it, and how it looks.
import type { MechanismJoint, Network } from "../../checks/mechanism/network.ts";
import type { Line, ModelView, PartView } from "../../checks/view.ts";
import type { Vec3 } from "../../math.ts";

export interface Tie {
  joint: MechanismJoint;
  to: string; // the body at the other end
}

export interface Bearing {
  at: Vec3; // the middle of the hole
  body: string; // that has the hole
}

// Bodies that turn on one line and are held together by axles in the holes of shaft joints.
export interface Shaft {
  bodies: string[];
  line: Line;
  parts: PartView[];
  bearings: Bearing[];
}

// The network of a set with every ball on a pin or an axle counted to the body it is plugged into: turning there moves nothing.
export interface Scene {
  view: ModelView;
  net: Network;
  body: (part: string) => string;
  bodies: Map<string, PartView[]>;
  frame: string; // the largest body, which stands
  ties: (body: string) => Tie[]; // to other bodies
  joints: MechanismJoint[]; // between two bodies, balls that a file draws beside their sockets too
  links: (body: string) => Tie[]; // by a ball or a hinge to what moves on its own: through a pin or an axle on the hinge's line to what else turns there
  parts: (body: string) => PartView[];
  shaftOf: (body: string) => Shaft | null;
  wheelIn: (body: string) => PartView | null; // a wheel, or a hub that turns in its bearing
  bearsWheel: (body: string) => string | null; // the body with the wheel that turns in this one, or this one when it holds a wheel
}

export interface Value {
  of: string; // the parameter
  class?: string; // the instance's class, for a parameter that several have
  key: string[]; // tells apart values that do not compare, such as those of two rings
  value: number | string; // studs, a count, or a word
}

export interface Instance {
  set: string;
  class: string; // what the mechanism is named, whether or not classes.json has a class of that id
  key: string; // the part its places are told from
  parts: string[]; // the parts it uses, the key part first
  values: Value[];
}

export interface SeenPart {
  title: string; // LDraw's
  kind: string | null; // of the structure; null: no part of it
  colour: number; // LDraw's code, the finishes of a colour as one
  clear: boolean; // transparent
  turned: boolean; // off the axes
  seen: number; // points at which it is the nearest part, from the four sides and above
}

export interface Shares {
  shaped: number; // of the visible structure: the panels, the slopes, the bent parts and those off the axes
  panels: number; // of all that is seen, as is `bricks`: bricks, plates, tiles and slopes
  bricks: number;
  body: number; // of the structure, as are the other colours
  neutral: number;
  accent: number;
  covered: number; // the three together
  lamps: number; // transparent parts
}

export interface Looks {
  set: string;
  shares: Shares;
  held: number[]; // by `panelsHeld`
  pairs: [fewer: number, more: number][]; // by `panelPairs`
}
