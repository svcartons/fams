/** Removes things a report must never carry: secrets, addresses of people, photos, long numbers. */
const RULES: [RegExp, string][] = [
  [/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, '[file]'],
  [/Bearer\s+[^\s"']+/gi, 'Bearer [removed]'],
  [/fams-kiosk-[\w.]+/g, '[kiosk token]'],
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]'],
  [/(password|passwd|secret|token|otp)(["']?\s*[:=]\s*)["']?[^\s"',}]+/gi, '$1$2[removed]'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/(postgres(?:ql)?:\/\/)[^\s"']+/gi, '$1[removed]'],
  [/(\/[^\s?"')]*)\?[^\s"')]*/g, '$1'],
  [/\d{7,}/g, '[number]'],
];

export function scrub(value: unknown, max = 500): string {
  let text = typeof value === 'string' ? value : value == null ? '' : String(value);
  text = text.slice(0, max * 2);
  for (const [pattern, replacement] of RULES) text = text.replace(pattern, replacement);
  return text.slice(0, max);
}

/** `/api/workers/EMP042/face` and `/api/workers/EMP043/face` are the same fault. */
export const normalisePath = (path: string): string =>
  path.split('?')[0].split('/').map((part) => (/\d/.test(part) ? ':id' : part)).join('/');
