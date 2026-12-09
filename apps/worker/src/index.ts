import { PROMPTS, loadPrompt, type PromptName } from "@postula/core/prompts";
import { db, log } from "./db";
import { pollSources } from "./veille";
import { scoreJobs } from "./scoring";

// Worker de veille : relit les sources arrivées à échéance, puis note les
// nouvelles offres. `--once` fait un seul passage (utile en test et en cron).
// À partir de S3, il traitera aussi la génération de documents.

const once = process.argv.includes("--once");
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
    log(`passage terminé : ${veille.sources} source(s) lue(s), ${veille.newJobs} nouvelle(s) offre(s), ${scored} offre(s) notée(s)`);
  } catch (e) {
    log(`passage en échec : ${e instanceof Error ? e.message : e}`);
  }
}

await tick();
if (once) process.exit(0);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopping = true;
    log("arrêt demandé");
  });
}
while (!stopping) {
  await new Promise((resolve) => setTimeout(resolve, TICK_SECONDS * 1000));
  if (!stopping) await tick();
}
