// Appels à Google : renouvellement du jeton d'accès, création d'un brouillon.
// Seule la portée gmail.compose est demandée ; ce code n'appelle jamais l'envoi.

const TOKEN_URL = process.env.GOOGLE_OAUTH_TOKEN_URL ?? "https://oauth2.googleapis.com/token";
const GMAIL_API = process.env.GMAIL_API_BASE ?? "https://gmail.googleapis.com";

/** L'utilisateur doit se reconnecter (accès retiré, jeton expiré ou révoqué). */
export class ReconnectError extends Error {}

export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET sont requis.");

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (body.error === "invalid_grant") throw new ReconnectError("L'accès à Gmail a été retiré ou a expiré.");
  if (!response.ok || !body.access_token) throw new Error(`Renouvellement du jeton impossible (${response.status}).`);
  return body.access_token;
}

export async function createDraft(accessToken: string, raw: string): Promise<{ id: string; messageId: string }> {
  const response = await fetch(`${GMAIL_API}/gmail/v1/users/me/drafts`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ message: { raw } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status === 401 || response.status === 403) {
    throw new ReconnectError("Gmail a refusé l'accès : reconnectez votre compte.");
  }
  const body = (await response.json().catch(() => ({}))) as { id?: string; message?: { id?: string } };
  if (!response.ok || !body.id) throw new Error(`Création du brouillon impossible (${response.status}).`);
  return { id: body.id, messageId: body.message?.id ?? "" };
}
