import { Router } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../middleware/auth.middleware";
import { gatewayStatus, setGateway } from "../services/paymentGateway";

export const gatewayRouter = Router();
gatewayRouter.get("/", async (_req, res) => {
  res.set("Cache-Control", "no-store").json(await gatewayStatus());
});
gatewayRouter.post("/", async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({
    accountId: z.string().trim().regex(/^acct_[A-Za-z0-9]{4,64}$/),
    enabled: z.boolean(),
  }).strict().safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({ message: "Enter a Stripe account ID beginning with acct_." });
    return;
  }
  try {
    const { accountId, enabled } = parsed.data;
    if (!await setGateway(req.user.id, accountId, enabled)) {
      res.status(409).json({ message: "Check the Stripe account ID, test configuration and account eligibility, then refresh." });
      return;
    }
    res.set("Cache-Control", "no-store").json(await gatewayStatus());
  } catch {
    res.status(502).json({ message: "Could not confirm the change. Refresh to check the current status." });
  }
});
