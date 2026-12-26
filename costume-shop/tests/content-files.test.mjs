// The two kinds of smaller copies a mirror may have: packed files (.hmv4) and Brotli (.bundle.br). The data is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import { brotliCompressSync } from "node:zlib";
import { test } from "bun:test";
import { encode } from "@msgpack/msgpack";
import { createMirrorContent } from "../src/content/mirrorContent.ts";
import { brotliFile, packedFiles } from "../src/content/packedBundles.ts";

const face = "live_pv/model/characterv2/face/01/";
const row = (bundleName, crc, fileSize) => [bundleName, { bundleName, crc, fileSize, hash: "", dependencies: [] }];
const rows = new Map([row(`${face}0003`, 30, 3), row(`${face}0001`, 10, 1), row(`${face}0002`, 20, 2), row(`${face}common`, 5, 5),
  row("live_pv/model/characterv2/face/02/0001", 7, 7), row("live_pv/model/characterv2/body/01/0001", 40, 4)]);

const unityFile = seed => {
  const bytes = new Uint8Array(200_000);
  bytes.set(new TextEncoder().encode("UnityFS\0"));
  let state = 1;
  for (let i = 8; i < bytes.length; i++) bytes[i] = (state = Math.imul(state, 1103515245) + 12345 >>> 0) >>> 16;
  for (let i = 90_000; i < 100_000; i++) bytes[i] ^= seed;
  return bytes;
};

const fixture = name => fs.readFileSync(new URL(`fixtures/${name}.hmv4`, import.meta.url));
const body = "live_pv/model/characterv2/body/01/0001", third = `${face}0003`;
const PACKED = new Map([[packedFiles(body, rows)[0], fixture("body")], [packedFiles(third, rows)[0], fixture("face")], [packedFiles(third, rows)[1], fixture("face-shared")]]);
const BUNDLES = new Map([[body, unityFile(5)], [third, unityFile(3)]]);

function mirror({ packed = [], brotli = [], encoded = true, says }) {
  const files = new Map(), asked = [];
  for (const name of packed) for (const file of packedFiles(name, rows)) files.set(`/m/packed/${file}`, PACKED.get(file));
  for (const name of brotli) files.set(`/m/packed/${brotliFile(name, rows.get(name))}`, brotliCompressSync(BUNDLES.get(name)));
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
    const { pathname } = new URL(request.url), file = files.get(pathname);
    asked.push(pathname);
    if (pathname === "/m/current.json") return Response.json({ catalog: "c.msgpack", ...says });
    if (pathname === "/m/c.msgpack") return new Response(encode({ version: "1", bundles: Object.fromEntries(rows) }));
    return file ? new Response(file, { headers: pathname.endsWith(".br") && encoded ? { "Content-Encoding": "br" } : {} }) : new Response("", { status: 404 });
  } });
  return { base: `http://127.0.0.1:${server.port}/m/`, asked, stop: () => server.stop(true) };
}

const BOTH = { packedFiles: "packed/", packedBundles: "packed/" }, all = [body, third];
for (const [what, options, ends] of [
  ["only Brotli", { brotli: all, says: { packedBundles: "packed/" } }, [".br", ".br"]],
  ["Brotli without its encoding named", { brotli: all, encoded: false, says: { packedBundles: "packed/" } }, [".br", ".br"]],
  ["only packed files", { packed: all, says: { packedFiles: "packed/" } }, [".hmv4", ".hmv4"]],
  ["both", { packed: all, brotli: all, says: BOTH }, [".hmv4", ".hmv4"]],
  ["some of each", { packed: [third], brotli: [body], says: BOTH }, [".br", ".hmv4"]],
  ["neither", { says: BOTH }, [".bundle", ".bundle"]],
]) test(`a mirror with ${what}`, async () => {
  const host = mirror(options), context = { version: "1", signal: new AbortController().signal };
  try {
    const content = await createMirrorContent(host.base);
    for (const [i, name] of all.entries()) {
      host.asked.length = 0;
      const got = await content.provideBundle(rows.get(name), context);
      if (ends[i] === ".bundle") assert.ok(got.includes(`/bundles/${name}.bundle?h=`));
      else {
        assert.deepEqual(new Uint8Array(got), BUNDLES.get(name));
        assert.ok(host.asked.at(-1).endsWith(ends[i]));
      }
    }
  } finally { host.stop(); }
});

test("a folder outside the mirror is not followed", async () => {
  const host = mirror({ says: { packedBundles: "https://example.invalid/packed/" } });
  try {
    assert.equal(typeof (await createMirrorContent(host.base)).provideBundle(rows.get(body)), "string");
  } finally { host.stop(); }
});
