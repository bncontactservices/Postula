import { disconnectGmail } from "./gmail-actions";

const MESSAGES: Record<string, { text: string; error?: boolean }> = {
  ok: { text: "Gmail est connecté." },
  refuse: { text: "Connexion annulée : rien n'a été enregistré.", error: true },
  permission: {
    text: "La permission « créer des brouillons » n'a pas été accordée : recommencez et laissez-la cochée.",
    error: true,
  },
  erreur: { text: "La connexion a échoué. Réessayez.", error: true },
  non_configure: { text: "La connexion Gmail n'est pas configurée sur ce serveur.", error: true },
};

export function GmailCard({
  configured,
  connection,
  result,
}: {
  configured: boolean;
  connection: { email: string; last_error: string | null } | null;
  result?: string;
}) {
  const message = result ? MESSAGES[result] : undefined;
  return (
    <section className="card stack">
      <h2>Gmail</h2>
      <p className="muted">
        L&apos;agent crée un <strong>brouillon</strong> dans votre Gmail, avec votre CV et votre lettre en pièces jointes. Vous le relisez et
        l&apos;envoyez vous-même : Postula n&apos;envoie rien. La permission demandée est « créer des brouillons » ; la lecture de vos
        e-mails n&apos;est pas demandée.
      </p>
      {message && (
        <p className={`notice ${message.error ? "error" : "info"}`} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      )}
      {connection ? (
        <>
          <p>
            Connecté : <strong>{connection.email}</strong>
          </p>
          {connection.last_error && <p className="notice warn">{connection.last_error} Reconnectez votre compte.</p>}
          <div className="row">
            {configured && (
              <a className="button ghost" href="/auth/google/start">
                Reconnecter
              </a>
            )}
            <form action={disconnectGmail}>
              <button type="submit" className="button ghost danger">
                Déconnecter
              </button>
            </form>
          </div>
          <p className="muted small">
            « Déconnecter » supprime le jeton enregistré par Postula. Vous pouvez aussi retirer l&apos;accès depuis votre compte Google
            (Sécurité, Applications tierces).
          </p>
        </>
      ) : configured ? (
        <div>
          <a className="button primary" href="/auth/google/start">
            Connecter Gmail
          </a>
        </div>
      ) : (
        <p className="notice warn">Non disponible : la connexion Google n&apos;est pas encore configurée sur ce serveur.</p>
      )}
    </section>
  );
}
