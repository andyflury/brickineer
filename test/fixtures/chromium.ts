// Whether playwright-core has a Chromium to launch. A test that needs one names NO_CHROMIUM as its skip and launches it, or calls what does, with the arguments it needs.
import { chromium } from "playwright-core";

// Why a test that needs Chromium is skipped: it is not installed. False when it is; one that is installed and does not start fails the tests that launch it.
export const NO_CHROMIUM: string | false = await chromium.launch().then(
  (browser) => browser.close().then(() => false as const),
  (e: Error) => /Executable doesn't exist/.test(e.message) && "no Chromium for playwright-core; get it with npx playwright-core install chromium",
);
