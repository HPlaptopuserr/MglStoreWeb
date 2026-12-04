import { Router, type Router as ExpressRouter } from "express";
import { registerAuth } from "./auth";
import associations from "./associations";
import buildings from "./buildings";
import households from "./households";
import billing from "./billing";
import payments from "./payments";
import resident from "./resident";
import residentHomes from "./resident-homes";
import agreements from "./agreements";

const router: ExpressRouter = Router();
registerAuth(router);
router.use(associations);
router.use(buildings);
router.use(households);
router.use(billing);
router.use(payments);
router.use(resident);
router.use(residentHomes);
router.use(agreements);

export default router;
