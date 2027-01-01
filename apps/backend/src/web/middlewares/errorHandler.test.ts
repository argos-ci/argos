import express from "express";
import request from "supertest";
import { expect, it } from "vitest";

import { boom } from "@/util/error";

import { jsonErrorHandler } from "./errorHandler";

it.each([
  [boom(409, "Name already used."), 409, { message: "Name already used." }],
  [
    new Error("connect ECONNREFUSED 10.0.0.1:5432"),
    500,
    { message: "Internal Server Error" },
  ],
])("answers %s", async (error, status, body) => {
  const app = express();
  app.get("/", () => {
    throw error;
  });
  app.use(jsonErrorHandler());
  const res = await request(app).get("/").set("Accept", "application/json");
  expect(res.status).toBe(status);
  expect(res.body.error).toMatchObject(body);
});
