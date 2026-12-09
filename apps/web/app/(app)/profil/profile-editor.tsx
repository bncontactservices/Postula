"use client";

import type { MasterProfileData } from "@postula/core";
import { useActionState, useState } from "react";
import { saveProfile, type ProfileState } from "./actions";

const newId = () => crypto.randomUUID().slice(0, 8);

type Props = { initial: MasterProfileData; version: number | null; validatedAt: string | null };

export function ProfileEditor({ initial, version, validatedAt }: Props) {
  const [profile, setProfile] = useState<MasterProfileData>(initial);
  const [state, action, pending] = useActionState(saveProfile, {} as ProfileState);

  const doubt = (ref: string) => profile.douteux.find((d) => d.ref === ref);
  // Doutes qui ne portent pas sur un élément de liste (document entier, identité, résumé).
  const itemIds = new Set(
    [...profile.experiences, ...profile.formations, ...profile.certifications].map((i) => i.id),
  );
  const general = profile.douteux.filter((d) => !itemIds.has(d.ref) && !d.ref.startsWith("identite."));
  const clearDoubt = (ref: string) => setProfile((p) => ({ ...p, douteux: p.douteux.filter((d) => d.ref !== ref) }));

  function patch<K extends keyof MasterProfileData>(key: K, value: MasterProfileData[K]) {
    setProfile((p) => ({ ...p, [key]: value }));
  }
  function update<T extends { id: string }>(list: T[], id: string, change: Partial<T>): T[] {
    return list.map((item) => (item.id === id ? { ...item, ...change } : item));
  }

  const Flag = ({ id }: { id: string }) => {
    const d = doubt(id);
    if (!d) return null;
    return (
      <p className="notice warn small">
        À relire : {d.raison}{" "}
        <button type="button" className="link-button" onClick={() => clearDoubt(id)}>
          Marquer comme relu
        </button>
      </p>
    );
  };

  return (
    <form action={action} className="stack">
      <div className="status-row">
        <span className="badge">
          {version === null ? "Aucun profil" : validatedAt ? `Version ${version} validée` : `Version ${version} : brouillon`}
        </span>
        {profile.douteux.length > 0 && <span className="badge warn">{profile.douteux.length} point(s) à relire</span>}
      </div>

      {general.length > 0 && (
        <div className="notice warn">
          <strong>À vérifier :</strong>
          <ul>
            {general.map((d) => (
              <li key={`${d.ref}-${d.raison}`}>
                {d.raison}{" "}
                <button type="button" className="link-button" onClick={() => clearDoubt(d.ref)}>
                  Marquer comme relu
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <section className="card stack">
        <h2>Identité</h2>
        <div className="grid2">
          {(["nom", "email", "telephone", "ville", "pays"] as const).map((k) => (
            <label key={k} className="field">
              <span>{{ nom: "Nom complet", email: "E-mail", telephone: "Téléphone", ville: "Ville", pays: "Pays" }[k]}</span>
              <input
                value={profile.identite[k]}
                onChange={(e) => patch("identite", { ...profile.identite, [k]: e.target.value })}
              />
              {doubt(`identite.${k}`) && <span className="small warn-text">{doubt(`identite.${k}`)?.raison}</span>}
            </label>
          ))}
        </div>
        <label className="field">
          <span>Intitulé visé</span>
          <input value={profile.intitule_vise} onChange={(e) => patch("intitule_vise", e.target.value)} />
        </label>
        <label className="field">
          <span>Résumé</span>
          <textarea rows={3} value={profile.resume} onChange={(e) => patch("resume", e.target.value)} />
        </label>
      </section>

      <section className="card stack">
        <h2>Expériences</h2>
        {profile.experiences.map((e) => (
          <div key={e.id} className="item stack">
            <Flag id={e.id} />
            <div className="grid2">
              <Text label="Intitulé" value={e.titre} onChange={(v) => patch("experiences", update(profile.experiences, e.id, { titre: v }))} />
              <Text label="Employeur" value={e.employeur} onChange={(v) => patch("experiences", update(profile.experiences, e.id, { employeur: v }))} />
              <Text label="Début" value={e.debut} onChange={(v) => patch("experiences", update(profile.experiences, e.id, { debut: v }))} />
              <Text label="Fin (vide = poste actuel)" value={e.fin} onChange={(v) => patch("experiences", update(profile.experiences, e.id, { fin: v }))} />
              <Text label="Lieu" value={e.lieu} onChange={(v) => patch("experiences", update(profile.experiences, e.id, { lieu: v }))} />
            </div>
            <div className="stack">
              <span className="label">Missions</span>
              {e.missions.map((m) => (
                <div key={m.id} className="row">
                  <textarea
                    rows={2}
                    aria-label="Mission"
                    value={m.texte}
                    onChange={(ev) =>
                      patch("experiences", update(profile.experiences, e.id, { missions: update(e.missions, m.id, { texte: ev.target.value }) }))
                    }
                  />
                  <button
                    type="button"
                    className="button ghost"
                    onClick={() => patch("experiences", update(profile.experiences, e.id, { missions: e.missions.filter((x) => x.id !== m.id) }))}
                  >
                    Retirer
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="button ghost"
                onClick={() => patch("experiences", update(profile.experiences, e.id, { missions: [...e.missions, { id: newId(), texte: "" }] }))}
              >
                Ajouter une mission
              </button>
            </div>
            <button type="button" className="button ghost danger" onClick={() => patch("experiences", profile.experiences.filter((x) => x.id !== e.id))}>
              Supprimer cette expérience
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button ghost"
          onClick={() =>
            patch("experiences", [...profile.experiences, { id: newId(), titre: "", employeur: "", lieu: "", debut: "", fin: "", missions: [] }])
          }
        >
          Ajouter une expérience
        </button>
      </section>

      <section className="card stack">
        <h2>Formations</h2>
        {profile.formations.map((f) => (
          <div key={f.id} className="item stack">
            <Flag id={f.id} />
            <div className="grid3">
              <Text label="Diplôme" value={f.diplome} onChange={(v) => patch("formations", update(profile.formations, f.id, { diplome: v }))} />
              <Text label="Établissement" value={f.etablissement} onChange={(v) => patch("formations", update(profile.formations, f.id, { etablissement: v }))} />
              <Text label="Année" value={f.annee} onChange={(v) => patch("formations", update(profile.formations, f.id, { annee: v }))} />
            </div>
            <button type="button" className="button ghost danger" onClick={() => patch("formations", profile.formations.filter((x) => x.id !== f.id))}>
              Supprimer
            </button>
          </div>
        ))}
        <button type="button" className="button ghost" onClick={() => patch("formations", [...profile.formations, { id: newId(), diplome: "", etablissement: "", annee: "" }])}>
          Ajouter une formation
        </button>
      </section>

      <section className="card stack">
        <h2>Certifications</h2>
        {profile.certifications.map((c) => (
          <div key={c.id} className="item stack">
            <Flag id={c.id} />
            <div className="grid3">
              <Text label="Intitulé" value={c.intitule} onChange={(v) => patch("certifications", update(profile.certifications, c.id, { intitule: v }))} />
              <Text label="Organisme" value={c.organisme} onChange={(v) => patch("certifications", update(profile.certifications, c.id, { organisme: v }))} />
              <Text label="Année" value={c.annee} onChange={(v) => patch("certifications", update(profile.certifications, c.id, { annee: v }))} />
            </div>
            <button type="button" className="button ghost danger" onClick={() => patch("certifications", profile.certifications.filter((x) => x.id !== c.id))}>
              Supprimer
            </button>
          </div>
        ))}
        <button type="button" className="button ghost" onClick={() => patch("certifications", [...profile.certifications, { id: newId(), intitule: "", organisme: "", annee: "" }])}>
          Ajouter une certification
        </button>
      </section>

      <section className="card stack">
        <h2>Compétences et langues</h2>
        <div className="chips">
          {profile.competences.map((c) => (
            <span key={c.id} className="chip">
              <input aria-label="Compétence" value={c.nom} onChange={(e) => patch("competences", update(profile.competences, c.id, { nom: e.target.value }))} />
              <button type="button" aria-label="Retirer" onClick={() => patch("competences", profile.competences.filter((x) => x.id !== c.id))}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="button ghost" onClick={() => patch("competences", [...profile.competences, { id: newId(), nom: "" }])}>
            Ajouter une compétence
          </button>
        </div>
        {profile.langues.map((l) => (
          <div key={l.id} className="row">
            <Text label="Langue" value={l.langue} onChange={(v) => patch("langues", update(profile.langues, l.id, { langue: v }))} />
            <Text label="Niveau" value={l.niveau} onChange={(v) => patch("langues", update(profile.langues, l.id, { niveau: v }))} />
            <button type="button" className="button ghost" onClick={() => patch("langues", profile.langues.filter((x) => x.id !== l.id))}>
              Retirer
            </button>
          </div>
        ))}
        <button type="button" className="button ghost" onClick={() => patch("langues", [...profile.langues, { id: newId(), langue: "", niveau: "" }])}>
          Ajouter une langue
        </button>
      </section>

      {Object.keys(profile.masques).length > 0 && (
        <section className="card stack">
          <h2>Informations masquées</h2>
          <p className="muted small">Gardées pour vous, jamais envoyées dans vos CV ni vos lettres.</p>
          <ul>
            {Object.entries(profile.masques).map(([k, v]) => (
              <li key={k}>
                {k} : {v}
              </li>
            ))}
          </ul>
        </section>
      )}

      <input type="hidden" name="profile" value={JSON.stringify(profile)} />
      {state.error && (
        <div className="notice error" role="alert">
          {state.error}
          {state.problems && (
            <ul>
              {state.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {state.info && <p className="notice info">{state.info}</p>}
      <div className="row">
        <button type="submit" name="intent" value="enregistrer" className="button ghost" disabled={pending}>
          Enregistrer le brouillon
        </button>
        <button type="submit" name="intent" value="valider" className="button primary" disabled={pending}>
          Valider mon profil
        </button>
      </div>
    </form>
  );
}

function Text({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
