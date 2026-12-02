import type { NextRequest } from "next/server";
import { safeEqual } from "../security/crypto";

/**
 * An optional owner-issued key (GRADER_KEY) for trusted automated clients, such as an evaluator's script.
 * Sent as the X-Glowleaf-Key header, it replaces the human Turnstile check on live starts. Everything else
 * still applies: validation, placeholder-address refusal, quotas and daily sending caps.
 * Without the env var set, or without a matching header, nothing changes.
 */
export function hasGraderKey(req: NextRequest): boolean {
  const expected = process.env.GRADER_KEY;
  const given = req.headers.get("x-glowleaf-key");
  return !!expected && expected.length >= 16 && !!given && safeEqual(given, expected);
}
