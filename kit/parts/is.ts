// What a part is, by its English name: the one answer for every check, the sketch and the look-ups. Two patterns that look alike differ on purpose, and none stands in for another.
import type { Named, PartIs } from "@brickineer/engine/kit.ts";

const WHEEL = /^wheel\b|\bwheel \d|\b(tire|tyre)\b/i;
const PULLEY = /\bpulley\b/i;
const SLEEVE = /\bBush\b/;
const JOINER = /\bAxle Connector\b/;
const CARRIED = /wheel|bush|pulley|sprocket/i;
const SHAFT = /^Technic (?:Axle|Bush|Pin)\b/;
const PIN = /^Technic (?:Axle )?Pin\b(?! Connector)|^Technic Axle \d+L with Pin\b/;
const SOURCE = /\bbattery box\b/i;
const BAR = /^=?Technic (?:Beam|Liftarm)\b/;
const SHEET = /^Technic Panel (\d+) x (\d+) x 1$/;
const PIECE = /^(Brick|Plate) (\d+) x (\d+)$/;
const PRINTED = / (?:Print|Pattern)\b/;
const STRUTS = { bar: /^Technic Liftarm Thick 1 x \d+$/, brick: /^Technic Brick 1 x \d+ with Holes?$/ };

// The parts whose name misleads, by BrickLink number, each with what it is in truth.
export const MISLEADING: Record<string, Partial<PartIs>> = {
  "5405": { wheel: false }, // a knob wheel, a gear
  "47994": { pin: false }, // a connector with two pins and two clips
};

function read(name: string): PartIs {
  const [sheet, piece] = [SHEET.exec(name), PIECE.exec(name)];
  const sides = piece ? [Number(piece[2]), Number(piece[3])] : [];
  return {
    wheel: WHEEL.test(name), pulley: PULLEY.test(name), sleeve: SLEEVE.test(name), joiner: JOINER.test(name), carried: CARRIED.test(name), shaft: SHAFT.test(name), source: SOURCE.test(name), pin: PIN.test(name), bar: BAR.test(name),
    sheet: sheet && { wide: Number(sheet[1]), long: Number(sheet[2]) },
    piece: piece && { kind: piece[1] === "Brick" ? "brick" : "plate", wide: Math.min(...sides), long: Math.max(...sides) },
    strut: STRUTS.bar.test(name) ? "bar" : STRUTS.brick.test(name) ? "brick" : null,
    printed: PRINTED.test(name),
  };
}

const byName = new Map<string, PartIs>();

export function is({ id, name }: Named): PartIs {
  let own = byName.get(name);
  if (own === undefined) byName.set(name, own = read(name));
  return Object.hasOwn(MISLEADING, id) ? { ...own, ...MISLEADING[id] } : own;
}
