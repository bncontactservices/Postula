"use client";

import { useActionState } from "react";
import { requestFormRun, type FormRunState } from "./actions";

export function FormRunForm({ id, url, retry }: { id: string; url: string; retry?: boolean }) {
  const [state, action, pending] = useActionState(requestFormRun, {} as FormRunState);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={id} />
      <label className="field">
        <span>Adresse de la page de candidature</span>
        <input name="url" type="url" defaultValue={url} placeholder="https://…" required maxLength={2000} />
        <small className="muted">
          L&apos;agent ouvre cette page, remplit ce qui vient de votre profil et joint votre CV et votre lettre. Il ne clique sur aucun bouton :
          vous relisez et envoyez vous-même.
        </small>
      </label>
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      <div>
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Demande envoyée…" : retry ? "Réessayer" : "Préparer le formulaire"}
        </button>
      </div>
    </form>
  );
}
