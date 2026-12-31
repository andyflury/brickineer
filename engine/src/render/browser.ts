// Starts headless Chromium for everything that draws or encodes a picture. playwright-core is loaded with the first browser, never with a module.
import type { Browser } from "playwright-core";

export const CHROME_ARGS = ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]; // WebGL in software

// A new browser, which the caller closes. Where Chromium is not installed the error's first line names the missing program and its second the command that gets it.
export async function launch(args: string[] = []): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  try {
    return await chromium.launch({ args });
  } catch (e) {
    const [missing] = (e as Error).message.split("\n");
    if (!/Executable doesn't exist/.test(missing)) throw e;
    throw new Error(`${missing}\nrun brickineer doctor --fix, which installs Chromium`, { cause: e });
  }
}
