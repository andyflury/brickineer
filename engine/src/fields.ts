// Checks of data from outside, field by field: each takes a value and the place a refusal names, and returns the value with its type.
export type Check<T> = (value: unknown, at: string) => T;

const SHOWN = 80; // characters of a refused value that a refusal shows

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const fail = (at: string, what: string): never => {
  throw new Error(`${at}: ${what}`);
};
const refuse = (at: string, what: string, value: unknown): never => fail(at, value === undefined ? what : `${what}, not ${JSON.stringify(value).slice(0, SHOWN)}`);

export const text: Check<string> = (v, at) => (typeof v === "string" && v.trim() !== "" ? v : fail(at, "must be a text"));
export const count: Check<number> = (v, at) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(at, "must be a whole number"));
export const finite: Check<number> = (v, at) => (typeof v === "number" && Number.isFinite(v) ? v : fail(at, "must be a number"));

export const atMost = (most: number): Check<string> => (v, at) => (typeof v === "string" && v.length <= most ? v : fail(at, `must be text of at most ${most} characters`));
export const matching = (pattern: RegExp, what = `must match ${pattern}`): Check<string> => (v, at) => (typeof v === "string" && pattern.test(v) ? v : refuse(at, what, v));
export const oneOf = <const T extends string>(allowed: readonly T[]): Check<T> => (v, at) => (allowed.includes(v as T) ? (v as T) : refuse(at, `must be one of ${allowed.join(", ")}`, v));
export const list = <T>(each: Check<T>): Check<T[]> => (v, at) => (Array.isArray(v) ? v.map((x, i) => each(x, `${at}[${i}]`)) : fail(at, "must be a list"));
export const orNull = <T>(check: Check<T>): Check<T | null> => (v, at) => (v === null ? null : check(v, at));
export const optional = <T>(check: Check<T>): Check<T | undefined> => (v, at) => (v === undefined ? undefined : check(v, at));

// An object with these fields, in this order. A key it does not name is refused; in data of the library it is left out, so that an older app reads what a newer one wrote.
export function record<T>(fields: { [K in keyof T]-?: Check<T[K]> }, others: "refused" | "left out" = "refused"): Check<T> {
  return (v, at) => {
    if (!isRecord(v)) return fail(at, "must be an object");
    if (others === "refused") for (const key of Object.keys(v)) if (!Object.hasOwn(fields, key)) fail(`${at}.${key}`, "unknown key");
    const checked = Object.entries<Check<unknown>>(fields).map(([key, check]) => [key, check(v[key], `${at}.${key}`)]);
    return Object.fromEntries(checked.filter(([, value]) => value !== undefined)) as T;
  };
}
