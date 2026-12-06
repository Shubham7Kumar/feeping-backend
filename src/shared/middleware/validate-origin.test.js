
const express = require("express");
const request = require("supertest");

const createValidateOrigin = require("./validate-origin");

describe("validateOrigin", () => {
  let app;

  beforeEach(() => {
    app = express();

    app.use(
      createValidateOrigin("https://feeping.example.com"),
    );

    app.post("/api/v1/payments", (req, res) => {
      res.status(201).json({ success: true });
    });

    app.get("/api/v1/students", (req, res) => {
      res.status(200).json({ success: true });
    });

    app.post("/api/v1/webhooks/whatsapp", (req, res) => {
      res.status(200).json({ success: true });
    });

    app.post("/api/v1/webhooks/other", (req, res) => {
      res.status(200).json({ success: true });
    });
  });

  test("allows a matching Origin", async () => {
    await request(app)
      .post("/api/v1/payments")
      .set("Origin", "https://feeping.example.com")
      .expect(201);
  });

  test("rejects an untrusted Origin", async () => {
    const response = await request(app)
      .post("/api/v1/payments")
      .set("Origin", "https://malicious.example")
      .expect(403);

    expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  test("rejects a missing Origin", async () => {
    const response = await request(app)
      .post("/api/v1/payments")
      .expect(403);

    expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  test("allows safe GET requests without Origin", async () => {
    await request(app)
      .get("/api/v1/students")
      .expect(200);
  });

  test("rejects webhook POST without Origin", async () => {
    const response = await request(app)
      .post("/api/v1/webhooks/whatsapp")
      .expect(403);

    expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  test("rejects nested webhook POST without Origin", async () => {
    const response = await request(app)
      .post("/api/v1/webhooks/other")
      .expect(403);

    expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  test("allows webhook POST with the configured Origin", async () => {
    await request(app)
      .post("/api/v1/webhooks/whatsapp")
      .set("Origin", "https://feeping.example.com")
      .expect(200);
  });
});
