import { encryptToken } from "@postula/core/crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  GMAIL_SCOPE,
  STATE_COOKIE,
  VERIFIER_COOKIE,
  emailFromIdToken,
  exchangeCode,
  googleConfig,
  redirectUri,
} from "@/lib/google";
import { requireUser } from "@/lib/supabase/server";

function back(request: NextRequest, result: string) {
  const response = NextResponse.redirect(new URL(`/reglages?gmail=${result}`, request.url));
  response.cookies.delete({ name: STATE_COOKIE, path: "/auth/google" });
  response.cookies.delete({ name: VERIFIER_COOKIE, path: "/auth/google" });
  return response;
}

export async function GET(request: NextRequest) {
  const { supabase, userId } = await requireUser();
  const config = googleConfig();
  if (!config) return back(request, "non_configure");

  const params = request.nextUrl.searchParams;
  const state = request.cookies.get(STATE_COOKIE)?.value;
  const verifier = request.cookies.get(VERIFIER_COOKIE)?.value;
  const code = params.get("code");

  // Refus de l'utilisateur chez Google, ou réponse qui ne correspond pas à notre demande.
  if (params.get("error")) return back(request, "refuse");
  if (!state || !verifier || !code || params.get("state") !== state) return back(request, "erreur");

  const tokens = await exchangeCode({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirect: redirectUri(request.nextUrl.origin),
    code,
    verifier,
  });
  const email = emailFromIdToken(tokens?.id_token);
  if (!tokens?.refresh_token || !email) return back(request, "erreur");
  // L'utilisateur peut décocher la permission sur l'écran de consentement.
  if (!tokens.scope?.split(" ").includes(GMAIL_SCOPE)) return back(request, "permission");

  const { error } = await supabase.rpc("store_google_connection", {
    p_email: email,
    p_token: encryptToken(tokens.refresh_token, config.key),
    p_scope: GMAIL_SCOPE,
  });
  if (error) return back(request, "erreur");

  await supabase.from("audit_log").insert({ user_id: userId, event: "gmail_connecte", payload: {} });
  return back(request, "ok");
}
