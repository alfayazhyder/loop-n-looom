import assert from "node:assert/strict";
import test from "node:test";
import { signedCloudDelivery } from "../src/services/qcCloudinary";

test("versioned authenticated image delivery matches the Cloudinary SDK", () => {
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "fixture", CLOUDINARY_API_KEY: "fixture", CLOUDINARY_API_SECRET: "fixture-only",
  });
  const prefix = "https://res.cloudinary.com/fixture/image/authenticated/";
  const asset = "loop-n-looom/private-order-qc/fixture-order/fixture-photo.jpg";
  // Reference output from cloudinary@2.11.0 with analytics disabled.
  for (const version of [1, 1700000000]) {
    const path = `v${version}/${asset}`;
    assert.equal(signedCloudDelivery(prefix + path), prefix + "s--qk1bABcm--/" + path);
  }
  assert.throws(() => signedCloudDelivery(prefix + "v1/" + asset + "?extra=1"));
});
