import { randomUUID } from "node:crypto";
import { cloudinaryConfig as config, cloudRequest, destroyPrivateQcAsset, PrivateQcMediaError, signedCloudDelivery } from "./qcCloudinary";
export { destroyPrivateQcAsset, PrivateQcMediaError } from "./qcCloudinary";
import { prisma } from "../lib/prisma";

// QC photos MUST NOT use the public catalogue image delivery type.
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_QC_IMAGES = 24;
const MAX_RESPONSE_BYTES = MAX_BYTES + 4096;
const FOLDER = (orderId: string) => `loop-n-looom/private-order-qc/${orderId}`;

export function privateQcUploadEnabled(): boolean {
  try { config(); return true; } catch { return false; }
}

function validateImage(bytes: Buffer, mime: string): string {
  if (bytes.length === 0 || bytes.length > MAX_BYTES) {
    throw new PrivateQcMediaError("Photo must be 8 MB or smaller.", 413);
  }
  if (mime === "image/jpeg" && bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (mime === "image/png" && bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "png";
  if (mime === "image/webp" && bytes.length > 12 && bytes.toString("ascii",0,4) === "RIFF" && bytes.toString("ascii",8,12) === "WEBP") return "webp";
  throw new PrivateQcMediaError("Only valid JPEG, PNG or WebP photographs are accepted.", 415);
}

// Upload via Cloudinary's upload action and explicitly require authenticated delivery.
export async function uploadPrivateQcPhoto(orderId: string, bytes: Buffer, mime: string, caption: string) {
  validateImage(bytes,mime);
  config(); // Fail closed before touching the database.
  const order = await prisma.order.findUnique({where:{id:orderId}, select:{id:true,status:true}});
  if (!order) throw new PrivateQcMediaError("Order not found.",404);
  if (order.status !== "QUALITY_CHECK") throw new PrivateQcMediaError("QC photos can only be uploaded during quality check.",409);
  const count = await prisma.orderMedia.count({where:{orderId,type:"QUALITY_CHECK_PHOTO"}});
  if (count >= MAX_QC_IMAGES) throw new PrivateQcMediaError("Maximum 24 QC photographs per order.",409);

  const id = `${FOLDER(orderId)}/${randomUUID()}`;
  const params = {public_id:id, type:"authenticated", overwrite:"false", timestamp:String(Math.floor(Date.now()/1000))};
  const uploaded = await cloudRequest("upload",params,bytes,mime);
  const {cloud} = config();
  const publicId=uploaded.public_id;
  const format=uploaded.format;
  const version=uploaded.version;
  const type=uploaded.type;
  const secureUrl=uploaded.secure_url;
  if (publicId !== id || type !== "authenticated" || !["jpg","jpeg","png","webp"].includes(String(format)) ||
      typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 ||
      typeof secureUrl !== "string" || !secureUrl.startsWith(`https://res.cloudinary.com/${cloud}/image/authenticated/`)) {
    // If provider metadata is unexpected, do not persist an unprotected reference.
    await destroyPrivateQcAsset(id).catch(() => undefined);
    throw new PrivateQcMediaError("Private media provider returned unexpected metadata.",502);
  }
  const unsignedUrl = `https://res.cloudinary.com/${cloud}/image/authenticated/v${version}/${id}.${format}`;
  try {
    return await prisma.$transaction(async tx => {
      // Atomically invalidate existing consent and append the new photo.
      const updated=await tx.order.updateMany({where:{id:orderId,status:"QUALITY_CHECK"},
        data:{qcStatus:"PENDING",qcReviewedAt:null,qcReviewNote:null,qcPhotoFingerprint:null}});
      if (updated.count !== 1) throw new PrivateQcMediaError("Order is no longer in quality check.",409);
      if (await tx.orderMedia.count({where:{orderId,type:"QUALITY_CHECK_PHOTO"}}) >= MAX_QC_IMAGES) {
        throw new PrivateQcMediaError("Maximum 24 QC photographs per order.",409);
      }
      return tx.orderMedia.create({data:{orderId,type:"QUALITY_CHECK_PHOTO",url:unsignedUrl,publicId:id,caption:caption||null}});
    },{isolationLevel:"Serializable"});
  } catch(error) {
    // Cloud-only orphan cleanup on transaction failure. The DB transaction is rolled back.
    await destroyPrivateQcAsset(id).catch(() => undefined);
    throw error;
  }
}

function isPrivateAsset(orderId:string, publicId:string|null, url:string):boolean {
  if (!publicId || !publicId.startsWith(`${FOLDER(orderId)}/`)) return false;
  try {
    const {cloud} = config();
    const parsed=new URL(url);
    const prefix=`/${cloud}/image/authenticated/`;
    if (parsed.protocol!=="https:" || parsed.host!=="res.cloudinary.com" ||
        parsed.search!=="" || parsed.hash!=="" || !parsed.pathname.startsWith(prefix)) return false;
    const match=/^v[1-9][0-9]*\/(.+)\.(jpg|jpeg|png|webp)$/.exec(parsed.pathname.slice(prefix.length));
    return Boolean(match && match[1] === publicId);
  } catch { return false; }
}

export function protectedQcPhotoUrl(orderId:string, media:{id:string;publicId:string|null;url:string}, audience:"admin"|"customer") {
  if (!isPrivateAsset(orderId,media.publicId,media.url)) return null; // Legacy public links are not secure.
  return audience === "admin"
    ? `/backend/api/admin/orders/${encodeURIComponent(orderId)}/qc-media/${encodeURIComponent(media.id)}`
    : `/backend/api/customer/orders/${encodeURIComponent(orderId)}/qc-media/${encodeURIComponent(media.id)}`;
}

export async function fetchPrivateQcPhoto(orderId:string, mediaId:string, ownerId?:string) {
  if (ownerId) {
    const allowed=await prisma.order.findFirst({where:{id:orderId,userId:ownerId},select:{id:true}});
    if (!allowed) throw new PrivateQcMediaError("Photo not found.",404);
  }
  const record=await prisma.orderMedia.findFirst({where:{orderId,id:mediaId,type:"QUALITY_CHECK_PHOTO"},
    select:{id:true,orderId:true,publicId:true,url:true}});
  if (!record || !record.publicId) throw new PrivateQcMediaError("Photo not found.",404);
  if (!isPrivateAsset(orderId,record.publicId,record.url)) throw new PrivateQcMediaError("QC photograph cannot be delivered privately.",404);
  const delivery=signedCloudDelivery(record.url);
  try {
    const response=await fetch(delivery,{signal:AbortSignal.timeout(15_000),redirect:"error"});
    const mime=response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!response.ok || !["image/jpeg","image/png","image/webp"].includes(mime)) throw new Error("Invalid media response");
    const length=Number(response.headers.get("content-length")||"0");
    if (length > MAX_RESPONSE_BYTES) throw new Error("Response too large");
    if (!response.body) throw new Error("Missing media response body");
    const reader=response.body.getReader();
    const chunks:Uint8Array[]=[];
    let received=0;
    while (true) {
      const next=await reader.read();
      if (next.done) break;
      received+=next.value.byteLength;
      if (received>MAX_RESPONSE_BYTES) {await reader.cancel();throw new Error("Response too large");}
      chunks.push(next.value);
    }
    const bytes=Buffer.concat(chunks.map(chunk=>Buffer.from(chunk)),received);
    validateImage(bytes,mime);
    return {bytes,mime};
  } catch { throw new PrivateQcMediaError("Private photograph is temporarily unavailable.",502); }
}
