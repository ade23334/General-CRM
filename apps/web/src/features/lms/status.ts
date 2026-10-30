import type { BadgeTone } from "@/components/ui";

export function syncStatusTone(status: string): BadgeTone {
  switch (status) {
    case "SYNCED":
      return "green";
    case "FAILED":
      return "red";
    case "STALE":
    case "UNMATCHED":
      return "amber";
    default:
      return "neutral";
  }
}

export function eventStatusTone(status: string): BadgeTone {
  switch (status) {
    case "PROCESSED":
      return "green";
    case "FAILED":
    case "DEAD_LETTER":
      return "red";
    case "PROCESSING":
    case "RECEIVED":
      return "blue";
    default:
      return "neutral";
  }
}
