// Run from backend with: node --import tsx scripts/verify-cloudinary-stage.ts <staging cloud name>
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { apiSignature, cloudinaryConfig, cloudRequest, destroyPrivateQcAsset, signedCloudDelivery } from "../src/services/qcCloudinary";

const epoch = () => Math.floor(Date.now() / 1000);
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGNcEO3BQApgIkn1qIZRDUNKAwAPTgFj+rmzqAAAAABJRU5ErkJggg==", "base64");
const denied = (status: number) => [401, 403, 404].includes(status);
async function request(url: string, headers?: Record<string, string>) {
  return fetch(url, { headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000) });
}
async function image(url: string) {
  const response = await request(url);
  assert.equal(response.status, 200, "image response status");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pixel, "original PNG bytes");
}
async function main() {
  const { cloud, key, secret } = cloudinaryConfig();
  assert.equal(process.argv[2], cloud, "explicit staging cloud name required");
  const api = "https://api.cloudinary.com/v1_1/" + cloud;
  const headers = { Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64") };
  assert.equal((await request(api + "/ping", headers)).status, 200, "Admin API authentication");
  const id = "loop-n-looom/private-order-qc/" + randomUUID() + "/" + randomUUID();
  const metadata = api + "/resources/image/authenticated/" + encodeURIComponent(id);
  function download(expiresAt: number) {
    const params = { public_id: id, format: "png", type: "authenticated", timestamp: String(epoch()), expires_at: String(expiresAt) };
    return api + "/image/download?" + new URLSearchParams({ ...params, api_key: key, signature: apiSignature(params, secret) });
  }
  console.log("Authenticated staging API. Synthetic cleanup ID:", id);
  let signed = "";
  try {
    const asset = await cloudRequest("upload", { public_id: id, type: "authenticated", overwrite: "false", timestamp: String(epoch()) }, pixel, "image/png");
    const stored = await request(metadata, headers);
    assert.equal(stored.status, 200);
    const record = await stored.json();
    for (const info of [asset, record]) {
      assert.equal(info.public_id, id);
      assert.equal(info.type, "authenticated");
      assert.equal(info.resource_type, "image");
      assert.equal(info.format, "png");
      assert.equal(info.bytes, pixel.length);
    }
    assert.equal(asset.asset_id, record.asset_id);
    const root = "https://res.cloudinary.com/" + cloud + "/image/";
    const tail = "v" + record.version + "/" + id + ".png";
    const unsigned = root + "authenticated/" + tail;
    assert.equal(asset.secure_url, unsigned);
    assert.ok(denied((await request(unsigned)).status), "unsigned delivery");
    assert.ok(denied((await request(root + "upload/" + tail)).status), "public delivery");
    signed = signedCloudDelivery(unsigned);
    await image(signed);
    const wrong = signed.replace(/s--([\w-])/, (_, c) => "s--" + (c === "A" ? "B" : "A"));
    assert.ok(denied((await request(wrong)).status), "wrong signature");
    console.log("PASS stored configuration, signed bytes, public and invalid-signature denial.");
    const expiry = epoch() + 25;
    const limited = download(expiry);
    await image(limited);
    await wait(Math.max(0, (expiry + 3) * 1000 - Date.now()));
    const expired = await request(limited);
    assert.ok([400,401,403,410].includes(expired.status), "same download after expiry");
    await image(download(epoch() + 60));
    console.log("PASS identical download URL expired; fresh authorization returned original bytes.");
  } finally {
    await destroyPrivateQcAsset(id);
    assert.equal((await request(metadata, headers)).status, 404, "asset removed from authenticated storage");
    console.log("PASS exact synthetic asset cleanup.");
  }
  assert.ok(denied((await request(download(epoch() + 60))).status), "fresh download after deletion");
  for (let attempt = 0; attempt < 13; attempt++) {
    if (denied((await request(signed)).status)) {
      console.log("PASS previously working CDN URL denied after deletion.");
      return;
    }
    if (attempt < 12) await wait(10000);
  }
  throw new Error("Deleted asset remains available through the previously signed CDN URL.");
}
main().catch((error: unknown) => {
  // Neither fetch URLs nor provider bodies are safe to log.
  console.error(error instanceof assert.AssertionError ? error.message.split("\n")[0] :
    error instanceof Error && ["Private photo storage is not configured.", "Deleted asset remains available through the previously signed CDN URL.", "Cloud cleanup requires attention."].includes(error.message) ? error.message : "Staging provider check failed. Review provider configuration and synthetic cleanup ID.");
  process.exitCode = 1;
});
