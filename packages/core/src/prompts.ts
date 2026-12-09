import { readFileSync } from "node:fs";

// Prompts versionnés : chaque fichier de packages/core/prompts porte sa version
// dans son nom (nom.vN.txt). Une candidature enregistre les versions utilisées
// dans applications.prompt_versions. Réservé au worker (lecture de fichiers).

export const PROMPTS = {
  systeme: "v1",
  "analyse-offre": "v2",
  "generation-documents": "v2",
  formulaire: "v2",
} as const;

export type PromptName = keyof typeof PROMPTS;
export type TaskPromptName = Exclude<PromptName, "systeme">;

export function loadPrompt(name: PromptName): { name: PromptName; version: string; text: string } {
  const version = PROMPTS[name];
  const url = new URL(`../prompts/${name}.${version}.txt`, import.meta.url);
  return { name, version, text: readFileSync(url, "utf8") };
}

/** Prompt complet d'une tâche : le prompt système commun, puis celui de la tâche. */
export function buildTaskPrompt(task: TaskPromptName): {
  text: string;
  versions: Record<string, string>;
} {
  const systeme = loadPrompt("systeme");
  const tache = loadPrompt(task);
  return {
    text: `${systeme.text}\n\n${tache.text}`,
    versions: { systeme: systeme.version, [task]: tache.version },
  };
}
