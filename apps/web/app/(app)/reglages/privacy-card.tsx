import Link from "next/link";
import { longDate } from "@postula/core";
import { cancelDeletion, requestDeletion, setModelConsent } from "./donnees-actions";

export function PrivacyCard({
  modelConsent,
  deletionRequestedAt,
  deletionDelayHours,
  confirmationError,
}: {
  modelConsent: boolean;
  deletionRequestedAt: string | null;
  deletionDelayHours: number;
  confirmationError: boolean;
}) {
  const deletionAt = deletionRequestedAt ? new Date(new Date(deletionRequestedAt).getTime() + deletionDelayHours * 3_600_000) : null;
  return (
    <section className="card stack">
      <h2>Vos données</h2>
      <p className="muted">
        Vous gardez la maîtrise de vos données. <Link href="/confidentialite">Politique de confidentialité</Link>.
      </p>

      <div className="stack">
        <h3>Modèle d&apos;intelligence artificielle externe</h3>
        <p className="muted">
          {modelConsent
            ? "Autorisé : l'agent envoie à un fournisseur de modèle externe le texte des offres et les informations de votre profil nécessaires (jamais vos coordonnées, ni les champs masqués) pour analyser les offres et rédiger vos documents."
            : "Non autorisé : l'agent ne peut ni analyser les offres ni rédiger de documents. Rien n'est envoyé à un fournisseur externe."}
        </p>
        <form action={setModelConsent}>
          <input type="hidden" name="grant" value={modelConsent ? "non" : "oui"} />
          <button type="submit" className="button ghost">
            {modelConsent ? "Retirer cette autorisation" : "Autoriser l'usage d'un modèle externe"}
          </button>
        </form>
      </div>

      <div className="stack">
        <h3>Exporter mes données</h3>
        <p className="muted">Un fichier JSON avec votre profil, vos offres, candidatures, réponses, abonnement et journal, et des liens de téléchargement (valables 1 heure) vers vos documents.</p>
        <p>
          <a className="button ghost" href="/reglages/export">
            Télécharger mes données
          </a>
        </p>
      </div>

      <div className="stack">
        <h3>Supprimer mon compte</h3>
        {deletionAt ? (
          <>
            <p className="notice warn" role="status">
              Suppression demandée : votre compte, vos documents et vos données seront effacés vers le {longDate(deletionAt.toISOString().slice(0, 10))}. Vous
              pouvez annuler jusque-là.
            </p>
            <form action={cancelDeletion}>
              <button type="submit" className="button primary">
                Annuler la suppression
              </button>
            </form>
          </>
        ) : (
          <form action={requestDeletion} className="stack">
            <p className="muted">
              Efface votre profil, vos offres, candidatures, documents, réponses et l&apos;accès Gmail enregistré. Seules les pièces comptables de vos paiements
              sont conservées, sans lien avec vous. Délai d&apos;annulation : {deletionDelayHours} heures.
            </p>
            {confirmationError && (
              <p className="notice error" role="alert">
                Tapez exactement SUPPRIMER pour confirmer.
              </p>
            )}
            <label className="field">
              <span>Tapez SUPPRIMER pour confirmer</span>
              <input name="confirmation" autoComplete="off" required />
            </label>
            <div>
              <button type="submit" className="button ghost">
                Demander la suppression de mon compte
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
