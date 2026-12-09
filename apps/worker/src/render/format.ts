import type { CvContent } from "@postula/core";

export { contactLine, dateRange, longDate } from "@postula/core";

export class LayoutError extends Error {}

/**
 * Retire une mission : la dernière de l'expérience qui en compte le plus (les
 * missions sont classées de la plus à la moins utile ; à égalité, on touche
 * d'abord la plus ancienne). Aucun autre ajustement : ni police, ni marges.
 * Retourne null quand il n'y a plus rien à retirer.
 */
export function dropOneMission(cv: CvContent): CvContent | null {
  let target = -1;
  cv.experiences.forEach((e, i) => {
    if (e.missions.length > 0 && (target === -1 || e.missions.length >= cv.experiences[target]!.missions.length)) {
      target = i;
    }
  });
  if (target === -1) return null;
  return {
    ...cv,
    experiences: cv.experiences.map((e, i) => (i === target ? { ...e, missions: e.missions.slice(0, -1) } : e)),
  };
}
