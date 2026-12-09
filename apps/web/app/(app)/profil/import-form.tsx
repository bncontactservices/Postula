"use client";

import { useActionState } from "react";
import { importCv, type ProfileState } from "./actions";

export function ImportForm({ enabled }: { enabled: boolean }) {
  const [state, action, pending] = useActionState(importCv, {} as ProfileState);

  return (
    <form action={action} className="card stack">
      <div>
        <h2>Importer votre CV</h2>
        <p className="muted small">PDF ou Word (.docx), 5 Mo maximum, avec du texte sélectionnable.</p>
      </div>
      {!enabled && (
        <p className="notice info">
          L&apos;extraction automatique n&apos;est pas activée sur ce serveur : saisissez votre profil à la main
          ci-dessous.
        </p>
      )}
      <input type="file" name="cv" accept=".pdf,.docx,application/pdf" disabled={!enabled} required />
      <label className="choice">
        <input type="checkbox" name="consent" disabled={!enabled} />
        <span className="small">
          J&apos;accepte que le texte de mon CV soit envoyé à un fournisseur de modèle de langage externe pour
          en extraire mon profil. Je peux retirer ce consentement à tout moment.
        </span>
      </label>
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      {state.info && <p className="notice info">{state.info}</p>}
      <button type="submit" className="button primary" disabled={pending || !enabled}>
        {pending ? "Analyse en cours…" : "Importer et extraire"}
      </button>
    </form>
  );
}
