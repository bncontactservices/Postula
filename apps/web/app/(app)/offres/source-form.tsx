"use client";

import { useActionState } from "react";
import { addSource, type SourceState } from "./actions";

export function SourceForm() {
  const [state, action, pending] = useActionState(addSource, {} as SourceState);
  return (
    <form action={action} className="stack">
      <div className="row">
        <label className="field" style={{ maxWidth: "11rem" }}>
          <span>Type</span>
          <select name="type" defaultValue="rss">
            <option value="rss">Flux RSS ou Atom</option>
            <option value="api">API (JSON Feed)</option>
          </select>
        </label>
        <label className="field">
          <span>Adresse (https)</span>
          <input name="url" type="url" placeholder="https://exemple.org/offres/rss.xml" required maxLength={2000} />
        </label>
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Ajout…" : "Ajouter"}
        </button>
      </div>
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      {state.info && <p className="notice info">{state.info}</p>}
    </form>
  );
}
