import { prisma } from "../src/lib/prisma";
import { deliverStagingOrderEmails } from "../src/services/stagingOrderEmail.service";

deliverStagingOrderEmails()
  .then(counts => console.log("Staging order email batch", counts))
  .catch(() => { console.error("Staging email batch could not complete. Check configuration and outstanding claims."); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
