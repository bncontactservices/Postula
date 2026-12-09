// Contrôle des variables d'environnement avant la mise en ligne.
//   node scripts/check-env.mjs worker deploy/worker.env
//   node scripts/check-env.mjs web   apps/web/.env.production
// Sans fichier, lit l'environnement du processus. Code de sortie 1 s'il y a une erreur.
// Les valeurs ne sont jamais affichées.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function parseEnvFile(text) {
  const env = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    env[line.slice(0, eq).trim()] = value;
  }
  return env;
}

const isLocalUrl = (v) => /^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(v);
const isJwtLike = (v) => /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(v);

function base64Bytes(v) {
  try {
    return Buffer.from(v, "base64").length;
  } catch {
    return 0;
  }
}

/** @returns {{errors: string[], warnings: string[], notes: string[]}} */
export function checkEnv(target, env) {
  const errors = [];
  const warnings = [];
  const notes = [];
  const has = (k) => Boolean(env[k]);
  const need = (k, why) => {
    if (!has(k)) errors.push(`${k} manque (${why}).`);
  };
  const urlProd = (k) => {
    if (!has(k)) return;
    if (!/^https:\/\//i.test(env[k]) || isLocalUrl(env[k])) errors.push(`${k} doit être une adresse https publique, pas une adresse locale.`);
  };

  if (target !== "web" && target !== "worker") {
    errors.push(`Cible inconnue « ${target} » : web ou worker.`);
    return { errors, warnings, notes };
  }

  // Communs
  const urlKey = target === "web" ? "NEXT_PUBLIC_SUPABASE_URL" : "SUPABASE_URL";
  need(urlKey, "adresse du projet Supabase");
  urlProd(urlKey);

  if (has("TOKEN_ENCRYPTION_KEY") && base64Bytes(env.TOKEN_ENCRYPTION_KEY) !== 32) {
    errors.push("TOKEN_ENCRYPTION_KEY doit être 32 octets en base64 (openssl rand -base64 32).");
  }
  if (has("GOOGLE_CLIENT_ID") || has("GOOGLE_CLIENT_SECRET") || has("TOKEN_ENCRYPTION_KEY")) {
    for (const k of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TOKEN_ENCRYPTION_KEY"]) {
      if (!has(k)) errors.push(`${k} manque : la connexion Gmail a besoin des trois variables Google.`);
    }
  } else {
    notes.push("Connexion Gmail désactivée (variables Google absentes).");
  }
  if (!has("ANTHROPIC_API_KEY")) {
    notes.push(target === "web" ? "Import de CV désactivé (ANTHROPIC_API_KEY absente)." : "Notation et rédaction désactivées (ANTHROPIC_API_KEY absente).");
  }
  for (const k of ["ANTHROPIC_BASE_URL", "GOOGLE_OAUTH_AUTH_URL", "GOOGLE_OAUTH_TOKEN_URL", "GOOGLE_REVOKE_URL"]) {
    if (has(k)) errors.push(`${k} est réservée aux tests : ne pas la définir en production.`);
  }

  if (target === "web") {
    need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "clé publique du projet");
    for (const k of ["SUPABASE_SERVICE_ROLE_KEY", "CINETPAY_API_KEY", "CINETPAY_SITE_ID"]) {
      if (has(k)) errors.push(`${k} ne doit jamais être dans l'environnement du web.`);
    }
    if (has("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") && isJwtLike(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
      try {
        const claims = JSON.parse(Buffer.from(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.split(".")[1], "base64url").toString());
        if (claims.role === "service_role") errors.push("La clé publique est en fait une clé de service : mauvaise variable.");
      } catch {
        /* clé opaque : rien à vérifier */
      }
    }
    return { errors, warnings, notes };
  }

  // Worker
  need("SUPABASE_SERVICE_ROLE_KEY", "clé de service, réservée au worker");
  if (has("SUPABASE_SERVICE_ROLE_KEY") && has("SUPABASE_ANON_KEY") && env.SUPABASE_SERVICE_ROLE_KEY === env.SUPABASE_ANON_KEY) {
    errors.push("SUPABASE_SERVICE_ROLE_KEY est identique à la clé publique : mauvaise valeur.");
  }
  if (env.FORMS_ALLOW_LOCAL === "1") errors.push("FORMS_ALLOW_LOCAL=1 est interdit en production (le worker refuse de démarrer).");
  if (has("NODE_ENV") && env.NODE_ENV !== "production") warnings.push("NODE_ENV n'est pas « production » : le garde-fou FORMS_ALLOW_LOCAL est inactif.");

  if (has("BROWSER_EXECUTABLE_PATH")) {
    notes.push("Agent de formulaires activé (navigateur défini).");
    if (env.BROWSER_NO_SANDBOX === "1") warnings.push("BROWSER_NO_SANDBOX=1 : le navigateur ouvre des sites tiers sans son bac à sable. À éviter (voir docs/deploiement.md).");
  } else {
    notes.push("Agent de formulaires désactivé (BROWSER_EXECUTABLE_PATH absente).");
  }

  const payment = has("PAYMENT_PROVIDER") || has("CINETPAY_API_KEY") || has("CINETPAY_SITE_ID") || has("APP_URL");
  if (payment) {
    need("PAYMENT_PROVIDER", "agrégateur de paiement");
    need("CINETPAY_API_KEY", "clé de l'agrégateur");
    need("CINETPAY_SITE_ID", "identifiant du site chez l'agrégateur");
    need("APP_URL", "origine publique de l'application, pour la notification de paiement");
    urlProd("APP_URL");
    if (has("APP_URL") && /\/$/.test(env.APP_URL)) warnings.push("APP_URL se termine par « / » : retirez-le.");
    warnings.push("Adaptateur CinetPay non validé en bac à sable : tester avant d'ouvrir les paiements (README S6).");
  } else {
    notes.push("Paiement désactivé (variables de l'agrégateur absentes) : les abonnements impayés sont tout de même suspendus.");
  }

  for (const [k, min] of [["ACCOUNT_DELETION_DELAY_HOURS", 1], ["PREVIEW_RETENTION_DAYS", 1]]) {
    if (has(k) && !(Number(env[k]) >= min)) errors.push(`${k} doit être un nombre supérieur ou égal à ${min}.`);
  }
  return { errors, warnings, notes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [target, file] = process.argv.slice(2);
  if (!target) {
    console.error("Usage : node scripts/check-env.mjs <web|worker> [fichier.env]");
    process.exit(2);
  }
  const env = file ? parseEnvFile(readFileSync(file, "utf8")) : process.env;
  const { errors, warnings, notes } = checkEnv(target, env);
  for (const n of notes) console.log(`  ·  ${n}`);
  for (const w of warnings) console.log(`  ⚠  ${w}`);
  for (const e of errors) console.log(`  ✗  ${e}`);
  console.log(errors.length ? `\n${errors.length} erreur(s).` : "\nConfiguration cohérente.");
  process.exit(errors.length ? 1 : 0);
}
