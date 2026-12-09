"use client";

import { useActionState } from "react";
import { requestDraft, type DraftState } from "./actions";

export function DraftForm({
  id,
  suggestions,
  to,
  subject,
  body,
  retry,
}: {
  id: string;
  suggestions: string[];
  to: string;
  subject: string;
  body: string;
  retry?: boolean;
}) {
  const [state, action, pending] = useActionState(requestDraft, {} as DraftState);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={id} />
      <label className="field">
        <span>Destinataire</span>
        <input name="to" type="email" defaultValue={to} placeholder="recrutement@employeur.org" required maxLength={254} list="to-suggestions" />
        <datalist id="to-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <small className="muted">
          {suggestions.length > 0
            ? `Adresse(s) trouvée(s) dans l'offre : ${suggestions.join(", ")}. Vérifiez qu'elle est bien celle de l'employeur.`
            : "Aucune adresse trouvée dans l'offre : saisissez celle indiquée par l'employeur."}
        </small>
      </label>
      <label className="field">
        <span>Objet</span>
        <input name="subject" defaultValue={subject} required maxLength={300} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea name="body" defaultValue={body} rows={9} required maxLength={5000} />
      </label>
      <p className="muted small">Le CV et la lettre (PDF) seront joints au brouillon. Rien n&apos;est envoyé.</p>
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      <div>
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Demande envoyée…" : retry ? "Réessayer" : "Créer le brouillon Gmail"}
        </button>
      </div>
    </form>
  );
}
