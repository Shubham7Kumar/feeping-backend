
const express = require("express");
const authorize = require("../../shared/middleware/authorize");
const validate = require("../../shared/middleware/validate");

const { duesListQuerySchema } = require("./dues.validation");

function createDuesRoutes(duesController, authenticate) {
  const router = express.Router();

  router.use(authenticate);

  router.get(
    "/",
    authorize("owner", "admin"),
    validate(duesListQuerySchema, "query"),
    duesController.getDues,
  );

  return router;
}

module.exports = createDuesRoutes;
