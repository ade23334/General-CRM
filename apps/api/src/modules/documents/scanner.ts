import { connect } from "node:net";
import { env } from "../../config/env.js";

export type ScanResult = { verdict: "CLEAN" } | { verdict: "INFECTED"; signature: string };

/** Standard anti-virus test string; harmless, but every scanner reports it as infected. */
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!H+H*";

/** Development stand-in: flags the EICAR test string, passes everything else. */
async function sandboxScan(file: Buffer): Promise<ScanResult> {
  return file.includes(EICAR) ? { verdict: "INFECTED", signature: "Eicar-Test-Signature (sandbox)" } : { verdict: "CLEAN" };
}

/**
 * Streams the file to clamd with the INSTREAM command: "zINSTREAM\0", then chunks each prefixed
 * with a 4-byte big-endian length, then a zero-length chunk. Reply: "stream: OK" or
 * "stream: <signature> FOUND". Anything else (including a size-limit error) throws, and the
 * caller records the scan as FAILED.
 */
function clamavScan(file: Buffer): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT });
    const chunks: Buffer[] = [];
    socket.setTimeout(60_000, () => socket.destroy(new Error("ClamAV did not answer in time")));
    socket.on("error", reject);
    socket.on("data", (d) => chunks.push(d));
    socket.on("end", () => {
      const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
      const found = /^stream: (.+) FOUND$/.exec(reply);
      if (reply === "stream: OK") resolve({ verdict: "CLEAN" });
      else if (found) resolve({ verdict: "INFECTED", signature: found[1]!.slice(0, 200) });
      else reject(new Error(`Unexpected ClamAV reply: ${reply.slice(0, 200)}`));
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      const CHUNK = 64 * 1024;
      for (let i = 0; i < file.length; i += CHUNK) {
        const part = file.subarray(i, i + CHUNK);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length);
        socket.write(len);
        socket.write(part);
      }
      socket.end(Buffer.alloc(4));
    });
  });
}

export const scanFile = env.DOCUMENT_SCANNER === "clamav" ? clamavScan : sandboxScan;
