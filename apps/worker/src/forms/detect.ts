/// <reference lib="dom" />

// Exécuté dans la page : lit les champs et leur donne un identifiant stable.
export function detectInPage(maxFields: number) {
  const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const fields: {
    id: string;
    label: string;
    type: string;
    required: boolean;
    options: string[];
    maxLength: number | null;
  }[] = [];
  let hasPassword = false;
  let truncated = false;
  let n = 0;
  for (const el of Array.from(document.querySelectorAll("input, select, textarea")) as (
    | HTMLInputElement
    | HTMLSelectElement
    | HTMLTextAreaElement
  )[]) {
    const tag = el.tagName;
    const raw = tag === "SELECT" ? "select" : tag === "TEXTAREA" ? "textarea" : (el.getAttribute("type") || "text").toLowerCase();
    if (["hidden", "submit", "button", "image", "reset"].includes(raw)) continue;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const visible = style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
    if (raw === "password" && visible) hasPassword = true;
    if (!visible && raw !== "file") continue;
    if (fields.length >= maxFields) {
      truncated = true;
      break;
    }
    const aria = el.getAttribute("aria-labelledby")
      ?.split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    const labelEl = (el as HTMLInputElement).labels?.[0];
    const legend = el.closest("fieldset")?.querySelector("legend")?.textContent;
    let label = norm(labelEl?.textContent) || norm(el.getAttribute("aria-label")) || norm(aria);
    if (raw === "radio" || raw === "checkbox") label = norm([legend, label].filter(Boolean).join(" : "));
    label = (label || norm(el.getAttribute("placeholder")) || norm(el.getAttribute("name"))).replace(/\s*\*+\s*$/, "");
    const id = `c${++n}`;
    el.setAttribute("data-postula-id", id);
    const type =
      raw === "select" || raw === "textarea"
        ? raw
        : raw === "search"
          ? "text"
          : ["datetime-local", "month", "week"].includes(raw)
            ? "date"
            : ["text", "email", "tel", "url", "number", "date", "password", "checkbox", "radio", "file"].includes(raw)
              ? raw
              : "other";
    const options =
      tag === "SELECT"
        ? Array.from((el as HTMLSelectElement).options)
            .filter((o) => o.value !== "")
            .map((o) => norm(o.textContent))
            .slice(0, 80)
        : [];
    const max = (el as HTMLInputElement).maxLength;
    fields.push({
      id,
      label,
      type,
      required: (el as HTMLInputElement).required || el.getAttribute("aria-required") === "true",
      options,
      maxLength: max > 0 && max < 100000 ? max : null,
    });
  }
  const hasCaptcha = Boolean(
    document.querySelector(
      'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]',
    ),
  );
  return { fields, hasPassword, hasCaptcha, truncated };
}

