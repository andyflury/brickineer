// A photo without what a camera or a program wrote into it beside the picture, such as the place, the time and the device, for a service outside the computer.

export interface Photo {
  data: Buffer;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
}

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEPT = new Set(["tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT", "bKGD", "pHYs"]); // beside the chunks no decoder may pass over
const WEBP_KEPT = new Set(["VP8X", "VP8 ", "VP8L", "ALPH", "ICCP", "ANIM", "ANMF"]);
const WEBP_NOTED = 0x08 | 0x04; // the bits of VP8X that say EXIF and XMP are there
const ORIENTATION = 0x0112; // the EXIF tag that says how a photo is turned

// The orientation, 1 to 8, that the EXIF block of a JPEG gives, 1 without one that can be read.
function orientationOf(exif: Buffer): number {
  const tiff = exif.subarray(6);
  const little = tiff.toString("latin1", 0, 2) === "II";
  const u16 = (at: number): number => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number): number => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  try {
    const first = u32(4);
    for (let i = 0; i < u16(first); i += 1) {
      const entry = first + 2 + 12 * i;
      if (u16(entry) === ORIENTATION) return u16(entry + 8) >= 1 && u16(entry + 8) <= 8 ? u16(entry + 8) : 1;
    }
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  return 1;
}

// An EXIF segment that holds the orientation and nothing else.
function turned(orientation: number): Buffer {
  const segment = Buffer.from("ffe10022457869660000" + "4d4d002a00000008" + "0001" + "0112000300000001" + "0000000000000000", "hex");
  segment.writeUInt16BE(orientation, 28);
  return segment;
}

// Keeps the picture, its JFIF header, the Adobe mark that says how its colours are stored, and how it is turned. What follows its end, such as a film or a second picture, goes.
function jpeg(data: Buffer): Buffer {
  const kept = [data.subarray(0, 2)];
  let at = 2;
  while (at < data.length) {
    if (data[at] !== 0xff) throw new RangeError();
    while (data[at + 1] === 0xff) at += 1;
    const marker = data[at + 1];
    if (marker === 0xd9) return Buffer.concat([...kept, data.subarray(at, at + 2)]);
    let end = at + 2 + data.readUInt16BE(at + 2);
    if (end > data.length) throw new RangeError();
    const body = data.subarray(at + 4, end);
    // The packed picture runs to the next marker; a zero or a restart mark after ff is part of it.
    if (marker === 0xda) while (end < data.length && !(data[end] === 0xff && data[end + 1] !== 0 && !(data[end + 1] >= 0xd0 && data[end + 1] <= 0xd7))) end += 1;
    const noted = marker >= 0xe0 && marker <= 0xef || marker === 0xfe;
    if (!noted || marker === 0xe0 && body.toString("latin1", 0, 5) === "JFIF\0" || marker === 0xee && body.toString("latin1", 0, 5) === "Adobe") kept.push(data.subarray(at, end));
    else if (marker === 0xe1 && body.toString("latin1", 0, 6) === "Exif\0\0" && orientationOf(body) !== 1) kept.push(turned(orientationOf(body)));
    at = end;
  }
  return Buffer.concat(kept);
}

function png(data: Buffer): Buffer {
  const kept = [data.subarray(0, 8)];
  for (let at = 8; at < data.length;) {
    const [type, end] = [data.toString("latin1", at + 4, at + 8), at + 12 + data.readUInt32BE(at)];
    if (end > data.length) throw new RangeError();
    if (/^[A-Z]/.test(type) || PNG_KEPT.has(type)) kept.push(data.subarray(at, end));
    if (type === "IEND") break;
    at = end;
  }
  return Buffer.concat(kept);
}

function webp(data: Buffer): Buffer {
  const kept: Buffer[] = [];
  const all = Math.min(data.length, 8 + data.readUInt32LE(4));
  for (let at = 12; at < all;) {
    const [type, size] = [data.toString("latin1", at, at + 4), data.readUInt32LE(at + 4)];
    const chunk = Buffer.from(data.subarray(at, at + 8 + size + size % 2));
    if (chunk.length < 8 + size) throw new RangeError();
    if (type === "VP8X") chunk[8] &= ~WEBP_NOTED;
    if (WEBP_KEPT.has(type)) kept.push(chunk);
    at += 8 + size + size % 2;
  }
  const head = Buffer.from(data.subarray(0, 12));
  head.writeUInt32LE(4 + kept.reduce((n, c) => n + c.length, 0), 4);
  return Buffer.concat([head, ...kept]);
}

// The photo as its bytes say what it is, whatever its file is called, without what it carries beside the picture; its pixels are untouched. One that is no JPEG, PNG or WebP, or is damaged, is refused, so that none goes out unread.
export function withoutMetadata(data: Buffer): Photo {
  try {
    if (data.length > 2 && data.readUInt16BE(0) === 0xffd8) return { data: jpeg(data), mediaType: "image/jpeg" };
    if (data.subarray(0, 8).equals(PNG_HEAD)) return { data: png(data), mediaType: "image/png" };
    if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return { data: webp(data), mediaType: "image/webp" };
  } catch (e) {
    if (e instanceof RangeError) throw new Error("the picture is damaged and was not sent");
    throw e;
  }
  throw new Error("the picture is no JPEG, PNG or WebP and was not sent");
}
