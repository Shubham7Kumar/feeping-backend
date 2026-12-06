
const express = require("express");

const {
  createPaymentSchema,
  paymentListQuerySchema,
} = require("./payment.validation");

const validate = require("../../shared/middleware/validate");
const authorize = require("../../shared/middleware/authorize");

function createPaymentRoutes(paymentController, authenticate) {
  const router = express.Router();

  router.post(
    "/",
    authenticate,
    authorize("owner", "admin"),
    validate(createPaymentSchema),
    paymentController.create.bind(paymentController),
  );

  router.get(
    "/",
    authenticate,
    authorize("owner", "admin"),
    validate(paymentListQuerySchema, "query"),
    paymentController.list.bind(paymentController),
  );

  router.get(
    "/:paymentId/receipt",
    authenticate,
    authorize("owner", "admin"),
    paymentController.getReceipt.bind(paymentController),
  );

  return router;
}

module.exports = createPaymentRoutes;
