import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { STATE_COOKIE, VERIFIER_COOKIE, authorizationUrl, googleConfig, redirectUri } from "@/lib/google";
import { requireUser } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  await requireUser();
  const config = googleConfig();
  if (!config) return NextResponse.redirect(new URL("/reglages?gmail=non_configure", request.url));

  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  const response = NextResponse.redirect(
    authorizationUrl({ clientId: config.clientId, redirect: redirectUri(request.nextUrl.origin), state, challenge }),
  );
  const cookie = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/auth/google", maxAge: 600 };
  response.cookies.set(STATE_COOKIE, state, cookie);
  response.cookies.set(VERIFIER_COOKIE, verifier, cookie);
  return response;
}
