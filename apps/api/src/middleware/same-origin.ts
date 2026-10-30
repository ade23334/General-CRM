import type { RequestHandler } from "express";
import { env } from "../config/env.js";

// CSRF defence in depth alongside SameSite=Strict cookies: state-changing requests
// must come from the web app's origin.
export const requireSameOrigin: RequestHandler = (req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const origin = req.get("origin");
  if (origin && origin !== new URL(env.APP_URL).origin) {
    res.status(403).json({ error: { code: "FORBIDDEN_ORIGIN", message: "Origin not allowed" } });
    return;
  }
  next();
};
