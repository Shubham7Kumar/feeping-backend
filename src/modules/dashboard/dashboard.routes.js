const express = require("express");
const authorize = require("../../shared/middleware/authorize");

function createDashboardRoutes(dashboardController, authenticate) {
  const router = express.Router();

  router.use(authenticate);

  router.get(
    "/summary",
    authorize("owner", "admin"),
    dashboardController.getSummary,
  );

  return router;
}

module.exports = createDashboardRoutes;