import { PROMPTS, loadPrompt, type PromptName } from "@postula/core/prompts";
import { db, log } from "./db";
import { pollSources } from "./veille";
import { scoreJobs } from "./scoring";
import { generateDocuments } from "./documents";
import { createDrafts } from "./drafts";
import { runFormAgents } from "./formulaires";
import { writeFileSync } from "node:fs";
import { processPayments } from "./payments";
import { processAccountDeletions, purgeOldPreviews } from "./accounts";

// Worker de veille : relit les sources arrivées à échéance, puis note les
// nouvelles offres. `--once` fait un seul passage (utile en test et en cron).
// Il génère aussi les documents (CV, lettre) des candidatures en attente.

// Production : les réglages réservés aux tests ne doivent jamais être actifs (navigateur sur adresses locales).
if (process.env.NODE_ENV === "production" && process.env.FORMS_ALLOW_LOCAL === "1") {
  console.error("FORMS_ALLOW_LOCAL=1 est interdit en production.");
  process.exit(1);
}

const once = process.argv.includes("--once");
// Signe de vie lu par la sonde de santé du conteneur (voir Dockerfile).
const HEARTBEAT_FILE = process.env.HEARTBEAT_FILE ?? "/tmp/worker-heartbeat";
const beat = () => {
  try {
    writeFileSync(HEARTBEAT_FILE, String(Date.now()));
  } catch {
    // Pas de dossier inscriptible : la sonde sera simplement absente.
  }
};
const TICK_SECONDS = Number(process.env.WORKER_TICK_SECONDS ?? 300);

for (const name of Object.keys(PROMPTS) as PromptName[]) {
  const prompt = loadPrompt(name);
  log(`prompt ${prompt.name}.${prompt.version} : ${prompt.text.length} caractères`);
}

const { error } = await db.from("profiles").select("user_id", { head: true, count: "exact" });
if (error) {
  console.error("Base inaccessible :", error.message);
  process.exit(1);
}

async function tick() {
  try {
    const veille = await pollSources();
    const scored = await scoreJobs();
    const generated = await generateDocuments();
    const drafts = await createDrafts();
    const forms = await runFormAgents();
    log(`passage terminé : ${veille.sources} source(s) lue(s), ${veille.newJobs} nouvelle(s) offre(s), ${scored} offre(s) notée(s), ${generated} candidature(s) préparée(s), ${drafts} brouillon(s) Gmail, ${forms} formulaire(s) préparé(s)`);
  } catch (e) {
    log(`passage en échec : ${e instanceof Error ? e.message : e}`);
  }
}

// Les paiements et suppressions de compte tournent plus souvent que la veille : l'utilisateur attend son lien et sa confirmation.
const PAYMENT_TICK_SECONDS = Number(process.env.PAYMENT_TICK_SECONDS ?? 20);
async function paymentTick() {
  try {
    const r = await processPayments();
    if (r.links || r.settled || r.suspended) log(`paiements : ${r.links} lien(s), ${r.settled} confirmé(s), ${r.suspended} suspendu(s)`);
  } catch (e) {
    log(`paiements en échec : ${e instanceof Error ? e.message : e}`);
  }
  try {
    await processAccountDeletions();
    await purgeOldPreviews();
  } catch (e) {
    log(`conformité en échec : ${e instanceof Error ? e.message : e}`);
  }
  beat();
}

await tick();
await paymentTick();
if (once) process.exit(0);

let stopping = false;
const paymentTimer = setInterval(() => void paymentTick(), PAYMENT_TICK_SECONDS * 1000);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopping = true;
    clearInterval(paymentTimer);
    log("arrêt demandé");
  });
}
while (!stopping) {
  await new Promise((resolve) => setTimeout(resolve, TICK_SECONDS * 1000));
  if (!stopping) await tick();
}
