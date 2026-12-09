"use client";

import { AUTONOMY_LABELS, AUTONOMY_LEVELS } from "@postula/core";
import { useActionState } from "react";
import { saveSettings, type SettingsState } from "./actions";

export function SettingsForm({ autonomyLevel, locale }: { autonomyLevel: number; locale: string }) {
  const [state, action, pending] = useActionState(saveSettings, {} as SettingsState);

  return (
    <form action={action} className="card stack">
      <fieldset className="stack">
        <legend>Autonomie de l&apos;agent</legend>
        {AUTONOMY_LEVELS.map((level) => (
          <label key={level} className="choice">
            <input type="radio" name="autonomy_level" value={level} defaultChecked={level === autonomyLevel} />
            <span>{AUTONOMY_LABELS[level]}</span>
          </label>
        ))}
        <p className="muted small">
          Quel que soit le niveau, l&apos;envoi final et toute déclaration restent à votre main.
        </p>
      </fieldset>

      <label className="field">
        <span>Langue de l&apos;interface</span>
        <select name="locale" defaultValue={locale}>
          <option value="fr">Français</option>
          <option value="en">English</option>
        </select>
      </label>

      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
      {state.saved && <p className="notice info">Réglages enregistrés. Ils s&apos;appliquent aux prochaines candidatures.</p>}

      <button type="submit" className="button primary" disabled={pending}>
        {pending ? "Enregistrement…" : "Enregistrer"}
      </button>
    </form>
  );
}
