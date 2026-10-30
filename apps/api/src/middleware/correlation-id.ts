import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

export const correlationId: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  res.locals.correlationId = id;
  res.setHeader("X-Correlation-Id", id);
  next();
};
