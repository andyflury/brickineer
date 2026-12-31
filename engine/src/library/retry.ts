// How long an attempt to connect may take, and when a failed request is tried again: the one rule for the library, LDraw, Rebrickable, BrickNet's file and Brickognize, and for a 429 of OpenAI.
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

const CONNECT_MS = 4000; // of an attempt to connect to one address of a host; lets two retransmitted packets through, after 1 and after 3 seconds

// Gives every connection of this process CONNECT_MS for each address it tries. Each file that starts the app calls it before anything is fetched.
export const allowSlowConnections = (): void => setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_MS);

export interface RetryLimits {
  retries: number; // after the first try
  first: number; // seconds before the first retry, doubled before each further one, where the answer names no wait
  most: number; // seconds; an answer that asks for a longer wait is final
  limited?: number; // seconds after a 429 that names no wait, in place of the doubling ones
}

// The wait in seconds before the next try, or null when the failure is final, with the wait the answer asked for where that is longer than `most`.
export type Next = { wait: number } | { wait: null; asked?: number };

// What follows a failed try, the `tried`th from 1. `answer` is null where the connection was lost. A 429, a 5xx and a lost connection are tried again after the seconds Retry-After names, or else those of `limits`; every other answer is final.
export function afterFailure(answer: Response | null, tried: number, limits: RetryLimits): Next {
  if (answer !== null && answer.status !== 429 && answer.status < 500) return { wait: null };
  const named = Number(/^\d+$/.exec(answer?.headers.get("retry-after") ?? "")?.[0] ?? 0);
  const wait = named > 0 ? named : answer?.status === 429 && limits.limited !== undefined ? limits.limited : limits.first * 2 ** (tried - 1);
  if (wait > limits.most) return { wait: null, asked: wait };
  return tried > limits.retries ? { wait: null } : { wait };
}

export const RETRY: RetryLimits = { retries: 2, first: 1, most: 30 }; // of a request a family waits for

// Sends a request until its answer is final by `limits`, with a line on stderr before each wait, and returns that answer, whatever its status, with its body read whole; where the connection is lost to the end, the last reason is thrown. `what` names in the line whom the request goes to.
export async function sendAgain(what: string, send: () => Promise<Response>, limits: RetryLimits, pause: (ms: number) => Promise<void>): Promise<{ answer: Response; body: ArrayBuffer }> {
  for (let tried = 1; ; tried += 1) {
    let got: { answer: Response; body: ArrayBuffer } | null = null;
    let failure: unknown;
    try {
      const answer = await send();
      got = { answer, body: await answer.arrayBuffer() };
    } catch (e) {
      failure = e;
    }
    if (got?.answer.ok) return got;
    const { wait } = afterFailure(got?.answer ?? null, tried, limits);
    if (wait === null) {
      if (got === null) throw failure;
      return got;
    }
    console.error(`${what} ${got === null ? `could not be reached (${failure instanceof Error ? failure.message : String(failure)})` : `answered HTTP ${got.answer.status}`}; trying again in ${wait} s`);
    await pause(wait * 1000);
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
