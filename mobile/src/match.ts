/** The same matching as face-api's FaceMatcher on the web kiosk: the smallest average distance wins. */
export type Person = { name: string; descriptors: number[][] };

/** The web kiosk's default match limit (ai_threshold). */
export const LIMIT = 0.55;

export function distance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

export function bestMatch(face: number[], people: Person[], limit = LIMIT): { label: string; distance: number } {
  let best = { label: 'unknown', distance: Infinity };
  for (const p of people) {
    const mean = p.descriptors.reduce((s, d) => s + distance(face, d), 0) / (p.descriptors.length || 1);
    if (p.descriptors.length && mean < best.distance) best = { label: p.name, distance: mean };
  }
  return best.distance < limit ? best : { label: 'unknown', distance: best.distance };
}
