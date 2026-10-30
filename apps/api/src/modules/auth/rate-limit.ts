import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";

// In-memory limits are per API instance. Move to a shared store before running more than one instance.
const byIp = new RateLimiterMemory({ keyPrefix: "login_ip", points: 20, duration: 15 * 60 });
const byEmail = new RateLimiterMemory({ keyPrefix: "login_email", points: 5, duration: 15 * 60 });

/** Returns seconds to wait if either limit is exhausted, otherwise null. */
export async function consumeLoginAttempt(ip: string, email: string): Promise<number | null> {
  try {
    await Promise.all([byIp.consume(ip), byEmail.consume(email)]);
    return null;
  } catch (err) {
    if (err instanceof RateLimiterRes) return Math.ceil(err.msBeforeNext / 1000);
    throw err;
  }
}

export async function resetEmailAttempts(email: string) {
  await byEmail.delete(email);
}
