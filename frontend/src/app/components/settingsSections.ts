// The Settings sections, in the order they are listed: the main menu shows them under
// Settings, and the Settings page uses the same list (with icons) on a phone.
export type SettingsSection =
  | "profile"
  | "operational"
  | "shifts"
  | "permissions"
  | "ai_kiosk"
  | "biometric"
  | "security"
  | "notifications"
  | "payroll"
  | "backup"
  | "danger"
  | "terminals";

export const SETTINGS_GROUPS: { label: string; items: { id: SettingsSection; label: string; danger?: boolean }[] }[] = [
  {
    label: "Factory",
    items: [
      { id: "operational", label: "Hours and pay rules" },
      { id: "shifts", label: "Shifts" },
      { id: "payroll", label: "Salary" },
      { id: "backup", label: "Backup" },
    ],
  },
  {
    label: "Entrance tablet",
    items: [
      { id: "terminals", label: "Set up a tablet" },
      { id: "ai_kiosk", label: "Face check" },
      { id: "biometric", label: "Face data" },
    ],
  },
  {
    label: "People",
    items: [
      { id: "permissions", label: "Supervisor access" },
      { id: "security", label: "Sign-in and security" },
      { id: "notifications", label: "Alerts" },
    ],
  },
  {
    label: "You",
    items: [
      { id: "profile", label: "My account" },
      { id: "danger", label: "Delete data", danger: true },
    ],
  },
];

export const DEFAULT_SETTINGS_SECTION: SettingsSection = "operational";

const ALL = new Set<string>(SETTINGS_GROUPS.flatMap((g) => g.items.map((i) => i.id)));

/** The section named in the address (?section=shifts), or the first one. */
export function sectionFromSearch(search: string): SettingsSection {
  const id = new URLSearchParams(search).get("section") ?? "";
  return ALL.has(id) ? (id as SettingsSection) : DEFAULT_SETTINGS_SECTION;
}

export const settingsHref = (id: SettingsSection) => `/settings?section=${id}`;
