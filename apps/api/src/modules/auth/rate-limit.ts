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

// Password reset: requests per IP and per email address, and reset attempts per IP.
const resetRequestByIp = new RateLimiterMemory({ keyPrefix: "reset_req_ip", points: 10, duration: 60 * 60 });
const resetRequestByEmail = new RateLimiterMemory({ keyPrefix: "reset_req_email", points: 3, duration: 60 * 60 });
const resetAttemptByIp = new RateLimiterMemory({ keyPrefix: "reset_try_ip", points: 20, duration: 60 * 60 });

const waitSeconds = async (consume: () => Promise<unknown>) => {
  try {
    await consume();
    return null;
  } catch (err) {
    if (err instanceof RateLimiterRes) return Math.ceil(err.msBeforeNext / 1000);
    throw err;
  }
};

/** Seconds to wait if the IP has made too many reset requests, otherwise null. */
export const consumeResetRequestIp = (ip: string) => waitSeconds(() => resetRequestByIp.consume(ip));
/** False when this address has had too many reset links recently (the caller still answers generically). */
export const allowResetRequestEmail = async (email: string) => (await waitSeconds(() => resetRequestByEmail.consume(email))) === null;
/** Seconds to wait if the IP has made too many reset attempts, otherwise null. */
export const consumeResetAttempt = (ip: string) => waitSeconds(() => resetAttemptByIp.consume(ip));
