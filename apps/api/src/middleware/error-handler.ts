import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import type { ApiError } from "@mfcrm/contracts";

// Never leak internal error messages or stack traces to clients.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const correlationId = res.locals.correlationId as string | undefined;
  if (err instanceof ZodError) {
    const body: ApiError = { error: { code: "VALIDATION_ERROR", message: "Invalid request", correlationId, details: err.flatten() } };
    res.status(400).json(body);
    return;
  }
  console.error({ correlationId, err });
  const body: ApiError = { error: { code: "INTERNAL_ERROR", message: "Unexpected error", correlationId } };
  res.status(500).json(body);
};
