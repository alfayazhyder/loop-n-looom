import { createHash } from "node:crypto";

export class PrivateQcMediaError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export function cloudinaryConfig() {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const key = process.env.CLOUDINARY_API_KEY?.trim();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloud || !key || !secret || !/^[a-zA-Z0-9_-]+$/.test(cloud)) {
    throw new PrivateQcMediaError("Private photo storage is not configured.", 503);
  }
  return { cloud, key, secret };
}

export function apiSignature(params: Record<string, string>, secret: string): string {
  return createHash("sha1").update(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join("&") + secret).digest("hex");
}

export async function cloudRequest(path: string, params: Record<string,string>, file?: Buffer, mime?: string) {
  const {cloud,key,secret} = cloudinaryConfig();
  const form = new FormData();
  for (const [k,v] of Object.entries(params)) form.set(k,v);
  form.set("api_key",key);
  form.set("signature",apiSignature(params,secret));
  if (file && mime) form.set("file", new Blob([new Uint8Array(file)],{type:mime}),"quality-check-image");
  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/${path}`, {
      method:"POST", body:form, signal:AbortSignal.timeout(25_000), redirect:"error",
    });
    const result: unknown = await response.json();
    if (!response.ok || !result || typeof result !== "object") throw new Error("Provider rejected request");
    return result as Record<string,unknown>;
  } catch {
    throw new PrivateQcMediaError("Private media provider is unavailable.",502);
  }
}

export function signedCloudDelivery(unsignedUrl: string) {
  const { cloud, secret } = cloudinaryConfig();
  const prefix = `https://res.cloudinary.com/${cloud}/image/authenticated/`;
  if (!unsignedUrl.startsWith(prefix)) throw new PrivateQcMediaError("Invalid authenticated image URL.", 400);
  const path = unsignedUrl.slice(prefix.length);
  const match = /^v[1-9][0-9]*\/(loop-n-looom\/private-order-qc\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp))$/.exec(path);
  if (!match) throw new PrivateQcMediaError("Invalid authenticated image path.", 400);
  // Cloudinary signs the public ID including its format. The version stays in the URL.
  const signature = createHash("sha1").update(match[1] + secret).digest("base64url").slice(0, 8);
  return `${prefix}s--${signature}--/${path}`;
}

export async function destroyPrivateQcAsset(publicId:string) {
  if (!/^loop-n-looom\/private-order-qc\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(publicId)) return;
  const result=await cloudRequest("destroy",{public_id:publicId,type:"authenticated",invalidate:"true",timestamp:String(Math.floor(Date.now()/1000))});
  if (result.result!=="ok" && result.result!=="not found") throw new PrivateQcMediaError("Cloud cleanup requires attention.",502);
}
