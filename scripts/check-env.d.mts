export function parseEnvFile(text: string): Record<string, string>;
export function checkEnv(
  target: string,
  env: Record<string, string | undefined>,
): { errors: string[]; warnings: string[]; notes: string[] };
