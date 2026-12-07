import { newsletter } from "./routes/newsletter.routes";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";

import { prisma } from "./lib/prisma";
import { env } from "./config/env";
import { enforceRequestSecurity } from "./middleware/requestSecurity.middleware";
import adminRouter from "./routes/admin.routes";
import authRouter from "./routes/auth.routes";
import catalogTaxonomyRouter from "./routes/catalogTaxonomy.routes";
import customerAddressRouter from "./routes/customerAddress.routes";
import customerCartRouter from "./routes/customerCart.routes";
import customerCheckoutRouter from "./routes/customerCheckout.routes";
import customerCustomRequestRouter from "./routes/customerCustomRequest.routes";
import customerOrderRouter, {
  publicOrderTrackingRouter,
} from "./routes/customerOrder.routes";
import customerPaymentRouter from "./routes/customerPayment.routes";
import customerProfileRouter from "./routes/customerProfile.routes";
import customerReviewRouter, {
  publicProductReviewRouter,
} from "./routes/customerReview.routes";
import productCatalogRouter from "./routes/productCatalog.routes";

import customerWishlistRouter from "./routes/customerWishlist.routes";

import customerReminderRouter from "./routes/customerReminder.routes";
import customerNotificationRouter from "./routes/customerNotification.routes";

import customerSupportRouter from "./routes/customerSupport.routes";

import { metaSandbox } from "./routes/metaSandbox.routes";
import { stripeSandbox } from "./routes/stripeSandbox.routes";

const app = express();

app.use(
  helmet(),
);

app.use(
  cors({
    origin:
      env.FRONTEND_URL,

    credentials:
      true,
  }),
);

app.use(
  enforceRequestSecurity,
);
app.use("/api/staging/stripe", cookieParser(), stripeSandbox);
app.use("/api/staging/meta", cookieParser(), metaSandbox);
app.use(
  express.json(),
);

app.use(
  cookieParser(),
);

let shuttingDown = false;
app.get("/health/live", (_req, res) => { res.set("Cache-Control", "no-store").sendStatus(200); });
app.get("/health/ready", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (shuttingDown) { res.sendStatus(503); return; }
  try {
    await prisma.$transaction(async tx => { await tx.$queryRaw`SELECT 1`; }, { maxWait: 2000, timeout: 2000 });
    res.sendStatus(shuttingDown ? 503 : 200);
  } catch {
    res.sendStatus(503);
  }
});

app.use("/api/customer/newsletter", newsletter);

app.get(
  "/",
  (_req, res) => {
    res.json({
      message:
        "LOOP_N_LOOOM backend is running",
    });
  },
);

app.use(
  "/api/auth",
  authRouter,
);

app.use(
  "/api/customer",
  customerProfileRouter,
);

app.use(
  "/api/customer/addresses",
  customerAddressRouter,
);

app.use(
  "/api/customer/custom-requests",
  customerCustomRequestRouter,
);

app.use(
  "/api/customer/orders",
  customerOrderRouter,
);

app.use(
  "/api/customer/support",
  customerSupportRouter,
);

app.use(
  "/api/customer/reminders",
  customerReminderRouter,
);

app.use(
  "/api/customer/notifications",
  customerNotificationRouter,
);

app.use(
  "/api/customer/wishlist",
  customerWishlistRouter,
);

app.use(
  "/api/customer/reviews",
  customerReviewRouter,
);

app.use(
  "/api/cart",
  customerCartRouter,
);

app.use(
  "/api/checkout",
  customerCheckoutRouter,
);

app.use(
  "/api/payments",
  customerPaymentRouter,
);

app.use(
  "/api/orders",
  publicOrderTrackingRouter,
);

app.use(
  "/api/products",
  publicProductReviewRouter,
);

app.use(
  "/api/products",
  productCatalogRouter,
);

app.use(
  "/api/catalog",
  catalogTaxonomyRouter,
);

app.use(
  "/api/admin",
  adminRouter,
);

const server = app.listen(
  { port: env.PORT, host: process.env.BIND_HOST },
  () => {
    console.log(
      `LOOP_N_LOOOM backend running on http://localhost:${env.PORT}`,
    );
  },
);

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 15000);
  deadline.unref();
  server.close(async error => {
    try {
      await prisma.$disconnect();
      process.exitCode = error ? 1 : 0;
    } catch {
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
