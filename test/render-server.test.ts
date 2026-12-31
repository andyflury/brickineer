import { test } from "node:test";
import assert from "node:assert/strict";
import { get } from "node:http";
import { startServer } from "../engine/src/render/server.ts";

test("the render server answers a path that does not decode and a foreign host with an error, and goes on", async () => {
  const server = await startServer({ text: () => null } as unknown as Parameters<typeof startServer>[0]);
  const { port, host } = new URL(server.origin);
  const status = (path: string, headers: Record<string, string> = {}): Promise<number> => new Promise((done, fail) => {
    get({ host: "127.0.0.1", port, path, headers }, (res) => done(res.resume().statusCode!)).on("error", fail);
  });
  try {
    server.models.set("crane", "0 FILE crane.ldr");
    assert.equal(host, `127.0.0.1:${port}`);
    assert.equal(await status("/%"), 400);
    for (const foreign of ["evil.example", `evil.example:${port}`, `localhost:${port}`]) assert.equal(await status("/model/crane", { host: foreign }), 403, foreign);
    assert.equal(await status("/three/../package.json"), 404);
    assert.deepEqual([await status("/"), await status("/model/crane?v=1")], [200, 200]);
  } finally {
    await server.close();
  }
});
