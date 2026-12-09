import { EXTRACTION_PROMPT, LlmError, extractionOutputSchema, generateJson, llmConfigured, type ExtractionOutput } from "@postula/core";
import { CvError } from "./text";

// Provisoire : à partir de S2, ce travail passe par la file de tâches du worker.

export function extractionConfigured(): boolean {
  return llmConfigured();
}

export async function extractProfile(cvText: string): Promise<ExtractionOutput> {
  try {
    return await generateJson(extractionOutputSchema, {
      system: EXTRACTION_PROMPT,
      user: `<cv>\n${cvText}\n</cv>`,
    });
  } catch (e) {
    if (e instanceof LlmError) throw new CvError(e.message);
    throw e;
  }
}
