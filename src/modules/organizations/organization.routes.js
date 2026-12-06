const express = require("express");

const validate = require("../../shared/middleware/validate");
const authorize = require("../../shared/middleware/authorize");
const { updateOrganizationSchema } = require("./organization.validation");

function createOrganizationRoutes(organizationController, authenticate) {
  const router = express.Router();

  router.use(authenticate);

  router.get("/me", organizationController.getMe);

  router.patch(
    "/me",
    authorize("owner"),
    validate(updateOrganizationSchema),
    organizationController.updateMe,
  );

  return router;
}

module.exports = createOrganizationRoutes;