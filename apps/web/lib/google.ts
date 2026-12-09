import "server-only";

// Connexion à Gmail (OAuth 2.0, code + PKCE). Seule la portée gmail.compose est
// demandée : créer des brouillons. L'application ne lit pas la boîte de réception.

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
export const STATE_COOKIE = "postula_google_state";
export const VERIFIER_COOKIE = "postula_google_verifier";

const AUTH_URL = process.env.GOOGLE_OAUTH_AUTH_URL ?? "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = process.env.GOOGLE_OAUTH_TOKEN_URL ?? "https://oauth2.googleapis.com/token";

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!clientId || !clientSecret || !key) return null;
  return { clientId, clientSecret, key };
}

export function redirectUri(origin: string) {
  return process.env.GOOGLE_REDIRECT_URI ?? `${origin}/auth/google/callback`;
}

export function authorizationUrl(input: { clientId: string; redirect: string; state: string; challenge: string }) {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirect,
    response_type: "code",
    scope: `openid email ${GMAIL_SCOPE}`,
    access_type: "offline",
    prompt: "consent", // garantit l'envoi d'un jeton de renouvellement
    include_granted_scopes: "false",
    state: input.state,
    code_challenge: input.challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

export async function exchangeCode(input: {
  clientId: string;
  clientSecret: string;
  redirect: string;
  code: string;
  verifier: string;
}) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      code_verifier: input.verifier,
      grant_type: "authorization_code",
      redirect_uri: input.redirect,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  return (await response.json()) as { refresh_token?: string; id_token?: string; scope?: string };
}

/** Adresse du compte, lue dans l'id_token reçu directement de Google par le canal TLS de l'échange. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  try {
    const payload = JSON.parse(Buffer.from(idToken?.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      email?: unknown;
    };
    return typeof payload.email === "string" && payload.email.length <= 320 ? payload.email : null;
  } catch {
    return null;
  }
}
