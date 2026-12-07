import {Router, raw} from "express";
import type {Response} from "express";
import {z} from "zod";
import {requireAuth} from "../middleware/auth.middleware";
import type {AuthenticatedRequest} from "../middleware/auth.middleware";
import {privateQcUploadEnabled, uploadPrivateQcPhoto, fetchPrivateQcPhoto, PrivateQcMediaError} from "../services/privateQcMedia.service";

const ids=z.object({orderId:z.string().uuid(),mediaId:z.string().uuid()});
const orderId=z.string().uuid();
function issue(res:Response,error:unknown) {
  if (error instanceof PrivateQcMediaError) {res.status(error.status).json({message:error.message});return;}
  res.status(500).json({message:"Private QC media operation failed."});
}
async function deliver(req:AuthenticatedRequest,res:Response,customer:boolean) {
  const parsed=ids.safeParse(req.params);
  if (!parsed.success) {res.status(400).json({message:"Invalid photograph ID."});return;}
  if (customer && !req.user?.id) {res.status(401).json({message:"Sign-in required."});return;}
  try {
    const file=await fetchPrivateQcPhoto(parsed.data.orderId,parsed.data.mediaId,customer ? req.user?.id : undefined);
    res.setHeader("Cache-Control","private, no-store, max-age=0");
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src 'none'; sandbox");
    res.setHeader("Content-Disposition","inline; filename=quality-check-photo");
    res.type(file.mime).send(file.bytes);
  } catch(error) {issue(res,error);}
}

// Parent /api/admin router already enforces authenticated ADMIN/SUPER_ADMIN role and rate limits.
export const adminPrivateQcMediaRouter=Router();
adminPrivateQcMediaRouter.get("/qc-media-status",(_req,res)=>res.json({uploadEnabled:privateQcUploadEnabled(),maxBytes:8*1024*1024}));
adminPrivateQcMediaRouter.post("/orders/:orderId/qc-photo-upload",
  raw({type:["image/jpeg","image/png","image/webp"],limit:"8mb"}),
  async(req:AuthenticatedRequest,res:Response)=>{
    const parsed=orderId.safeParse(req.params.orderId);
    if (!parsed.success) {res.status(400).json({message:"Invalid order ID."});return;}
    if (!Buffer.isBuffer(req.body)) {res.status(415).json({message:"Upload a JPEG, PNG or WebP photograph."});return;}
    let caption="";
    try { caption=typeof req.headers["x-qc-caption"]==="string" ? decodeURIComponent(req.headers["x-qc-caption"]).trim():""; }
    catch {res.status(400).json({message:"Invalid caption encoding."});return;}
    if (caption.length>300 || /[\r\n]/.test(caption)) {res.status(400).json({message:"Invalid caption."});return;}
    try {
      const photo=await uploadPrivateQcPhoto(parsed.data,req.body,req.headers["content-type"]?.split(";")[0]?.toLowerCase()||"",caption);
      res.status(201).json({photo:{id:photo.id,caption:photo.caption},message:"Private QC photo uploaded. Previous approval was invalidated."});
    } catch(error) {issue(res,error);}
  });
adminPrivateQcMediaRouter.get("/orders/:orderId/qc-media/:mediaId",(req,res)=>deliver(req,res,false));

export const customerPrivateQcMediaRouter=Router();
customerPrivateQcMediaRouter.get("/:orderId/qc-media/:mediaId",requireAuth,(req,res)=>deliver(req,res,true));
