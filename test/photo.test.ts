// What a photo is sent with: its picture and how it is turned, and nothing a camera or a program wrote beside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import { launch } from "../engine/src/render/browser.ts";
import { withoutMetadata } from "../engine/src/render/photo.ts";
import { NO_CHROMIUM } from "./fixtures/chromium.ts";
import { JPEG, PNG, PROGRESSIVE, WEBP } from "./fixtures/pictures.ts";

const SECRET = "GPS 47.3769 N 8.5417 E";
const u16 = (n: number): Buffer => Buffer.from([n >> 8, n & 255]);
const segment = (marker: number, body: Buffer | string): Buffer => Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), Buffer.from(body as string, "latin1")]);

// An EXIF block, in either order of bytes, with an orientation and the secret as the name of the device.
function exif(orientation: number, little = false): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  const w16 = (n: number, at: number): number => (little ? tiff.writeUInt16LE(n, at) : tiff.writeUInt16BE(n, at));
  const w32 = (n: number, at: number): number => (little ? tiff.writeUInt32LE(n, at) : tiff.writeUInt32BE(n, at));
  tiff.write(little ? "II" : "MM", "latin1");
  w16(42, 2); w32(8, 4); w16(2, 8);
  w16(0x0110, 10); w16(2, 12); w32(SECRET.length + 1, 14); w32(tiff.length, 18);
  w16(0x0112, 22); w16(3, 24); w32(1, 26); w16(orientation, 30);
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff, Buffer.from(`${SECRET}\0`, "latin1")]);
}

const START = 2; // of a JPEG, after which its segments begin
const withSegments = (clean: Buffer, ...segments: Buffer[]): Buffer => Buffer.concat([clean.subarray(0, START), ...segments, clean.subarray(START)]);

function pngChunk(type: string, text: string): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(text, "latin1")]);
  const [size, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(text.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}

function webpChunk(type: string, text: string): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(text.length);
  return Buffer.concat([Buffer.from(type, "latin1"), size, Buffer.from(text, "latin1"), Buffer.alloc(text.length % 2)]);
}

function notedWebp(): Buffer {
  const noted = Buffer.concat([WEBP, webpChunk("EXIF", `${SECRET}!`), webpChunk("XMP ", SECRET)]);
  noted.writeUInt32LE(noted.length - 8, 4);
  noted[20] |= 0x0c;
  return noted;
}

test("a JPEG loses every note and what follows its end, and keeps its picture byte for byte", () => {
  for (const clean of [JPEG, PROGRESSIVE]) {
    const noted = Buffer.concat([withSegments(clean, segment(0xe1, exif(1)), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${SECRET}`), segment(0xe2, `MPF\0${SECRET}`), segment(0xed, SECRET), segment(0xee, SECRET), segment(0xe0, `JFXX\0${SECRET}`), segment(0xfe, SECRET)), Buffer.from(SECRET, "latin1"), clean]);
    const { data, mediaType } = withoutMetadata(noted);
    assert.equal(mediaType, "image/jpeg");
    assert.ok(data.equals(clean));
    assert.ok(withoutMetadata(clean).data.equals(clean));
  }
  const adobe = withSegments(JPEG, segment(0xee, Buffer.from("Adobe\0\x64\0\0\0\0\x01", "latin1")));
  assert.ok(withoutMetadata(adobe).data.equals(adobe), "the mark that says how the colours are stored stays");
});

test("a photo that is turned stays turned, with nothing else of its EXIF block", () => {
  for (const little of [false, true]) {
    const { data } = withoutMetadata(withSegments(JPEG, segment(0xe1, exif(6, little))));
    assert.equal(data.length, JPEG.length + 36);
    assert.ok(!data.includes(SECRET) && data.includes("Exif"));
    assert.ok(withoutMetadata(data).data.equals(data));
  }
  for (const broken of [exif(9), exif(6).subarray(0, 20), Buffer.from("Exif\0\0", "latin1")]) assert.ok(withoutMetadata(withSegments(JPEG, segment(0xe1, broken))).data.equals(JPEG));
});

test("a PNG and a WebP lose their notes and keep their pictures", () => {
  const notes = ["eXIf", "tEXt", "zTXt", "iTXt", "tIME", "caBX"].map((type) => pngChunk(type, SECRET));
  const noted = Buffer.concat([PNG.subarray(0, 33), ...notes, PNG.subarray(33), Buffer.from(SECRET, "latin1")]);
  assert.ok(noted.includes(SECRET));
  assert.deepEqual(withoutMetadata(noted), { data: PNG, mediaType: "image/png" });
  assert.ok(notedWebp().includes(SECRET));
  assert.deepEqual(withoutMetadata(notedWebp()), { data: WEBP, mediaType: "image/webp" });
});

test("a file that is no picture, or a damaged one, is refused", () => {
  for (const other of [Buffer.from("not really a jpeg"), Buffer.alloc(0), Buffer.from("....ftypheic")]) assert.throws(() => withoutMetadata(other), /no JPEG, PNG or WebP and was not sent/);
  for (const cut of [JPEG.subarray(0, 60), PNG.subarray(0, 40), WEBP.subarray(0, 100), Buffer.concat([JPEG.subarray(0, 2), Buffer.from(SECRET)])]) assert.throws(() => withoutMetadata(cut), /damaged and was not sent/);
});

test("a browser draws each picture as before, upright", { skip: NO_CHROMIUM }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const drawn = (data: Buffer, type: string): Promise<{ size: number[]; pixels: number[] }> => page.evaluate(async ({ text, type }) => {
      const image = await createImageBitmap(await (await fetch(`data:${type};base64,${text}`)).blob());
      const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      return { size: [image.width, image.height], pixels: [...ctx.getImageData(0, 0, image.width, image.height).data] };
    }, { text: data.toString("base64"), type });
    const turnedPhoto = withSegments(JPEG, segment(0xe1, exif(6)));
    assert.deepEqual((await drawn(turnedPhoto, "image/jpeg")).size, [16, 24]);
    for (const noted of [turnedPhoto, withSegments(PROGRESSIVE, segment(0xe1, exif(1))), notedWebp()]) {
      const { data, mediaType } = withoutMetadata(noted);
      assert.deepEqual(await drawn(data, mediaType), await drawn(noted, mediaType));
    }
  } finally {
    await browser.close();
  }
});
