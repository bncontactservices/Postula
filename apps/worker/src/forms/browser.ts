import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { assertSourceUrl, isPrivateIp, type DetectedField, type PlannedField } from "@postula/core";
import { detectInPage } from "./detect";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

// Navigateur de l'agent de formulaires. Garanties, appliquées ici et non par le modèle :
//  - aucun clic : le module n'expose que fill / selectOption / setInputFiles, donc aucun
//    bouton (envoi compris) n'est jamais actionné ;
//  - aucune requête autre que GET/HEAD/OPTIONS ne sort du navigateur : même une page qui
//    enverrait seule un formulaire ne transmet rien ;
//  - chaque requête (page, redirections, ressources) est revalidée : https, pas d'adresse
//    locale ou privée (résolution DNS comprise), plateformes interdites exclues ;
//  - contexte neuf à chaque passage : ni cookies, ni session, ni téléchargement.
// FORMS_ALLOW_LOCAL=1 (tests uniquement) autorise http://127.0.0.1 et localhost.

const allowLocal = () => process.env.FORMS_ALLOW_LOCAL === "1";
const SAFE_SCHEMES = new Set(["data:", "blob:", "about:"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export function browserExecutable(env: Record<string, string | undefined> = process.env): string | null {
  const path = env.BROWSER_EXECUTABLE_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : "");
  return path && existsSync(path) ? path : null;
}

export class PageBlockedError extends Error {}

export async function assertAllowedUrl(raw: string, cache = new Map<string, boolean>()): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PageBlockedError("Adresse invalide.");
  }
  if (SAFE_SCHEMES.has(url.protocol)) return;
  if (allowLocal() && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)) return;
  try {
    assertSourceUrl(raw);
  } catch (e) {
    throw new PageBlockedError(e instanceof Error ? e.message : "Adresse refusée.");
  }
  const host = url.hostname.toLowerCase();
  let ok = cache.get(host);
  if (ok === undefined) {
    try {
      const addresses = await lookup(host, { all: true });
      ok = addresses.length > 0 && !addresses.some((a) => isPrivateIp(a.address));
    } catch {
      ok = false;
    }
    cache.set(host, ok);
  }
  if (!ok) throw new PageBlockedError("Adresse non autorisée.");
}

export type Snapshot = {
  title: string;
  url: string;
  fields: DetectedField[];
  hasPassword: boolean;
  hasCaptcha: boolean;
  truncated: boolean;
};

const MAX_FIELDS = 120;

export type FillFile = { kind: "cv" | "lettre"; name: string; bytes: Uint8Array };

export class FormBrowser {
  private constructor(
    private browser: Browser,
    private context: BrowserContext,
    private page: Page,
    readonly blocked: { posts: number; urls: number },
  ) {}

  static async open(): Promise<FormBrowser> {
    const executablePath = browserExecutable();
    if (!executablePath) throw new Error("Aucun navigateur : définissez BROWSER_EXECUTABLE_PATH.");
    // Le navigateur ne reçoit aucun secret du worker (clés, jetons) dans son environnement.
    // Son bac à sable reste actif ; BROWSER_NO_SANDBOX=1 ne le coupe que si l'hébergement
    // l'impose (conteneur sans espaces de noms utilisateur) : voir docs/deploiement.md.
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      chromiumSandbox: process.env.BROWSER_NO_SANDBOX !== "1",
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", LANG: "C.UTF-8" },
    });
    try {
      const context = await browser.newContext({
        acceptDownloads: false,
        serviceWorkers: "block",
        viewport: { width: 1280, height: 900 },
        locale: "fr-FR",
      });
      // tsx/esbuild peut préfixer les fonctions de helpers (__name) : on les définit dans la page.
      await context.addInitScript("globalThis.__name = globalThis.__name || ((fn) => fn);");
      const blocked = { posts: 0, urls: 0 };
      const dnsCache = new Map<string, boolean>();
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (!SAFE_METHODS.has(request.method())) {
          blocked.posts++;
          return route.abort("blockedbyclient");
        }
        try {
          await assertAllowedUrl(request.url(), dnsCache);
        } catch {
          blocked.urls++;
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
      page.setDefaultTimeout(8_000);
      return new FormBrowser(browser, context, page, blocked);
    } catch (e) {
      await browser.close().catch(() => undefined);
      throw e;
    }
  }

  async goto(url: string): Promise<void> {
    await assertAllowedUrl(url);
    try {
      await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    } catch {
      throw new PageBlockedError("La page n'a pas pu être ouverte.");
    }
    await this.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  }

  async snapshot(): Promise<Snapshot> {
    const found = await this.page.evaluate(detectInPage, MAX_FIELDS);
    return {
      title: (await this.page.title().catch(() => "")).slice(0, 200),
      url: this.page.url(),
      fields: found.fields as DetectedField[],
      hasPassword: found.hasPassword,
      hasCaptcha: found.hasCaptcha,
      truncated: found.truncated,
    };
  }

  /** Remplit les champs du plan ; un champ qui résiste est rendu à l'utilisateur. Jamais de clic. */
  async fill(fields: PlannedField[], files: FillFile[]): Promise<PlannedField[]> {
    const out: PlannedField[] = [];
    for (const field of fields) {
      const locator = this.page.locator(`[data-postula-id="${field.champ_id}"]`);
      const giveBack = (motif: string): PlannedField => {
        const { valeur: _v, fichier: _f, ...rest } = field;
        return { ...rest, action: "demander", question: field.label || "Champ sans intitulé", motif };
      };
      try {
        if (field.action === "remplir" && field.valeur !== undefined) {
          if (field.type === "select") {
            await locator.selectOption({ label: field.valeur });
          } else {
            await locator.fill(field.valeur);
            if ((await locator.inputValue()) !== field.valeur) {
              out.push(giveBack("La page n'a pas accepté la valeur."));
              continue;
            }
          }
          out.push(field);
        } else if (field.action === "joindre" && field.fichier) {
          const file = files.find((f) => f.kind === field.fichier);
          if (!file) {
            out.push(giveBack("Document indisponible."));
            continue;
          }
          await locator.setInputFiles({ name: file.name, mimeType: "application/pdf", buffer: Buffer.from(file.bytes) });
          out.push(field);
        } else {
          out.push(field);
        }
      } catch {
        out.push(giveBack("Remplissage impossible sur cette page."));
      }
    }
    return out;
  }

  async screenshot(): Promise<Buffer> {
    return this.page.screenshot({ fullPage: true, type: "png", timeout: 15_000 });
  }

  async close(): Promise<void> {
    await this.context.close().catch(() => undefined);
    await this.browser.close().catch(() => undefined);
  }
}
