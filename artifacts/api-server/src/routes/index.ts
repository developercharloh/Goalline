import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import probetRouter from "./probet.js";
import payheroRouter from "./payhero.js";
import authRouter from "./auth.js";
import adminRouter from "./admin.js";
import referralPortalRouter from "./referral-portal.js";
import adminAffiliatePayoutsRouter from "./admin-affiliate-payouts.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(referralPortalRouter);
router.use(adminRouter);
router.use(adminAffiliatePayoutsRouter);
router.use(probetRouter);
router.use(payheroRouter);

export default router;
