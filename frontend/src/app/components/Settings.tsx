import { useState, useEffect } from "react";
import { clampThreshold } from "../../modules/kiosk";
import { toast } from "sonner";
import {
  Shield,
  Camera,
  Clock,
  Bell,
  Download,
  Users,
  AlertTriangle,
  ChevronRight,
  CheckCircle2,
  Save,
  RotateCcw,
  Fingerprint,
  Info,
  Plus,
  Layers,
  Copy,
  ExternalLink,
  LogOut,
  UserCircle,
  X,
  Eye,
  EyeOff,
  Smartphone,
  HardDriveDownload,
} from "lucide-react";
import {
  getSettings,
  getDeviceHealth,
  saveSettings,
  getNetworks,
  factoryReset,
  getShifts,
  createShift,
  updateShift,
  deleteShift,
  changePassword,
  setupMfa,
  enableMfa,
  disableMfa,
  purgeDescriptors,
  purgeAudit,
  getPayrollExports,
  createPayrollExport,
  downloadPayrollExport,
  regenerateKioskToken,
  exportAuditArchive,
  type SystemSettings,
  type Shift,
  type PayrollExportRecord,
  type DeviceHealthRecord,
} from "../../api/client";
import { deviceHealthStatus, formatDeviceLastSeen } from "../../modules/kiosk/deviceHealthStatus";
import { useAuth } from "../hooks/useAuth";
import { EmailCard, PasswordHints, SignIns } from "../../modules/recovery";
import { BackupSettings } from "../../modules/backup";
import { useLocation, useNavigate } from "react-router";
import { SETTINGS_GROUPS, sectionFromSearch, settingsHref, type SettingsSection } from "./settingsSections";
import { PwaInstallButton } from "./PwaInstallButton";
import { Avatar } from "./ui/PersonAvatar";

// ── Types ─────────────────────────────────────────────────────────────────────

type Section = SettingsSection;

interface NavGroup {
  label: string;
  items: { id: Section; label: string; icon: React.ReactNode; danger?: boolean }[];
}

const sectionIcons: Record<Section, React.ReactNode> = {
  operational: <Clock size={16} />,
  shifts: <Layers size={16} />,
  payroll: <Download size={16} />,
  terminals: <Smartphone size={16} />,
  ai_kiosk: <Camera size={16} />,
  biometric: <Fingerprint size={16} />,
  permissions: <Users size={16} />,
  security: <Shield size={16} />,
  notifications: <Bell size={16} />,
  profile: <UserCircle size={16} />,
  backup: <HardDriveDownload size={16} />,
  danger: <AlertTriangle size={16} />,
};

const navGroups: NavGroup[] = SETTINGS_GROUPS.map((g) => ({
  label: g.label,
  items: g.items.map((i) => ({ ...i, icon: sectionIcons[i.id] })),
}));

const sectionMeta: Record<Section, string> = {
  profile: "Your name, password and two-step sign-in.",
  operational: "Lunch, overtime, weekly offs and holiday pay.",
  shifts: "Your shifts and how many workers each one needs.",
  permissions: "What supervisors can see and change, and who can sign in.",
  ai_kiosk: "How the entrance tablet recognises faces.",
  biometric: "How face data is captured, kept and deleted.",
  security: "Sign-in limits, the tablet key and the audit log.",
  notifications: "Who is told what, and how.",
  payroll: "Rounding, currency and past salary files.",
  backup: "Keep a daily copy of your data on your own computer.",
  danger: "Remove workers' data. This cannot be undone.",
  terminals: "Put the check-in screen on a tablet at the entrance.",
};

// ── Primitive UI Components ────────────────────────────────────────────────────

function Toggle({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => !disabled && onChange(!checked)}
      disabled={disabled}
      className={`fams-settings-toggle ${checked ? "is-on" : ""} ${disabled ? "is-disabled" : ""}`}
    >
      <span className="fams-settings-toggle-knob" />
    </button>
  );
}

function NumberInput({
  value,
  onChange,
  suffix,
  min,
  max,
}: {
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  min?: number;
  max?: number;
}) {
  return (
    <div className="fams-settings-number-wrap">
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
      />
      {suffix && <span className="fams-settings-number-suffix">{suffix}</span>}
    </div>
  );
}

function TextInput({
  value,
  onChange,
  placeholder,
  className = "",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`fams-settings-input ${className}`}
    />
  );
}

function SelectInput({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="fams-settings-select"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Card({
  children,
  className = "",
  style = {},
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div className={`fams-settings-card ${className}`} style={style}>
      {children}
    </div>
  );
}

function CardHeader({
  title,
  description,
  titleStyle = {},
  action,
}: {
  title: string;
  description: string;
  titleStyle?: React.CSSProperties;
  action?: React.ReactNode;
}) {
  return (
    <div className="fams-settings-card-header">
      <div>
        <h2 className="fams-settings-card-title" style={titleStyle}>
          {title}
        </h2>
        <p className="fams-settings-card-desc">{description}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
  last = false,
  tag,
  disabled = false,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
  tag?: { label: string; color: "green" | "amber" | "red" | "blue" };
  disabled?: boolean;
}) {
  return (
    <div
      className={`fams-settings-row ${last ? "" : ""} ${disabled ? "is-disabled" : ""}`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="fams-settings-row-title">{title}</p>
          {tag && (
            <span className="fams-settings-tag" data-color={tag.color}>
              {tag.label}
            </span>
          )}
        </div>
        <p className="fams-settings-row-desc">{description}</p>
      </div>
      <div className="shrink-0 pt-0.5">
        <Toggle checked={checked} onChange={onChange} disabled={disabled} />
      </div>
    </div>
  );
}

function InfoBox({
  children,
  type = "info",
}: {
  children: React.ReactNode;
  type?: "info" | "warning" | "success";
}) {
  const icon = {
    info: (
      <Info size={16} className="fams-settings-info-icon" data-type="info" />
    ),
    warning: (
      <AlertTriangle
        size={16}
        className="fams-settings-info-icon"
        data-type="warning"
      />
    ),
    success: (
      <CheckCircle2
        size={16}
        className="fams-settings-info-icon"
        data-type="success"
      />
    ),
  }[type];

  return (
    <div className="fams-settings-info" data-type={type}>
      {icon}
      <p>{children}</p>
    </div>
  );
}

function StatusBadge({
  status,
}: {
  status: "active" | "inactive" | "error" | "pending";
}) {
  return (
    <span className="fams-settings-status" data-status={status}>
      <span className="fams-settings-status-dot" />
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}

// ── Section: Profile ──────────────────────────────────────────────────────────

function ProfileSection({
  currentUser,
  logout,
  updateAuthUser: _updateAuthUser,
  minPassword,
}: {
  minPassword: number;
  currentUser: any;
  logout: () => void;
  updateAuthUser: (data: any) => void;
}) {
  const [pwForm, setPwForm] = useState({ current: "", new: "", confirm: "" });
  const [pwLoading, setPwLoading] = useState(false);
  const [showFields, setShowFields] = useState<Record<string, boolean>>({});
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaOtpauth, setMfaOtpauth] = useState<string | null>(null);
  const [mfaOtp, setMfaOtp] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const needsCurrentPassword = currentUser?.hasPassword !== false;
  const canManageMfa = ["admin", "hr", "supervisor"].includes(
    currentUser?.role || "",
  );
  const mfaEnabled = !!currentUser?.mfaEnabled;

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.new !== pwForm.confirm)
      return toast.error("New passwords do not match");
    if (needsCurrentPassword && pwForm.new === pwForm.current)
      return toast.error("That is your old password. Choose a different one.");
    setPwLoading(true);
    try {
      await changePassword({
        ...(needsCurrentPassword ? { currentPassword: pwForm.current } : {}),
        newPassword: pwForm.new,
      });
      toast.success(
        needsCurrentPassword
          ? "Password updated successfully"
          : "Password set successfully — you can also sign in with username and password",
      );
      setPwForm({ current: "", new: "", confirm: "" });
      _updateAuthUser({ hasPassword: true, authProvider: "local" });
    } catch (err: any) {
      toast.error(err.message || "Failed to update password");
    } finally {
      setPwLoading(false);
    }
  };

  const handleMfaSetup = async () => {
    setMfaLoading(true);
    try {
      const res = await setupMfa();
      setMfaSecret(res.secret);
      setMfaOtpauth(res.otpauthUrl);
      setMfaOtp("");
      toast.success("Scan the secret in your authenticator app, then confirm with a code");
    } catch (err: any) {
      toast.error(err.message || "Failed to start MFA setup");
    } finally {
      setMfaLoading(false);
    }
  };

  const handleMfaEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaLoading(true);
    try {
      await enableMfa(mfaOtp);
      _updateAuthUser({ mfaEnabled: true, mfaEnrollmentSuggested: false });
      setMfaSecret(null);
      setMfaOtpauth(null);
      setMfaOtp("");
      toast.success("Two-factor authentication enabled");
    } catch (err: any) {
      toast.error(err.message || "Invalid authenticator code");
    } finally {
      setMfaLoading(false);
    }
  };

  const handleMfaDisable = async () => {
    const otp = prompt("Enter the 6-digit code from your authenticator app to turn off two-step sign-in");
    if (!otp) return;
    setMfaLoading(true);
    try {
      await disableMfa(otp.trim());
      _updateAuthUser({ mfaEnabled: false });
      setMfaSecret(null);
      setMfaOtpauth(null);
      toast.success("Two-factor authentication disabled");
    } catch (err: any) {
      toast.error(err.message || "Failed to disable MFA");
    } finally {
      setMfaLoading(false);
    }
  };

  const fields = [
    needsCurrentPassword
      ? { label: "Current password", key: "current" as const, auto: "current-password" }
      : null,
    { label: "New password", key: "new" as const, auto: "new-password" },
    { label: "New password again", key: "confirm" as const, auto: "new-password" },
  ].filter(Boolean) as { label: string; key: "current" | "new" | "confirm"; auto: string }[];

  return (
    <div className="fams-settings-stack">
      <Card>
        <div className="fams-account">
          <Avatar name={currentUser?.name || "?"} photo={currentUser?.avatarUrl} />
          <div className="fams-account-text">
            <p className="fams-account-name">{currentUser?.name}</p>
            <p className="fams-account-meta">
              <span translate="no">@{currentUser?.username}</span>
              <span className="fams-chip is-out">{currentUser?.role}</span>
            </p>
          </div>
          <button type="button" onClick={logout} className="fams-btn fams-btn-outline">
            <LogOut size={14} aria-hidden="true" /> Sign out
          </button>
        </div>
      </Card>

      <EmailCard email={currentUser?.email} hasPassword={needsCurrentPassword} />

      <Card>
        <CardHeader
          title={needsCurrentPassword ? "Password" : "Set a password"}
          description={
            needsCurrentPassword
              ? "Change the password you sign in with."
              : "You sign in with Google. Set a password to also sign in with your username."
          }
        />
        <form onSubmit={handlePasswordChange} className="fams-settings-card-body fams-account-form">
          {fields.map(({ label, key, auto }) => {
            const isVisible = !!showFields[key];
            const id = `pw-${key}`;
            return (
              <div key={key} className="fams-account-field">
                <label htmlFor={id} className="fams-settings-label">{label}</label>
                <div className="fams-password">
                  <input
                    id={id}
                    name={key === "current" ? "current-password" : key === "new" ? "new-password" : "confirm-password"}
                    type={isVisible ? "text" : "password"}
                    autoComplete={auto}
                    required
                    value={pwForm[key]}
                    onChange={(e) => setPwForm({ ...pwForm, [key]: e.target.value })}
                    className="fams-input"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFields((prev) => ({ ...prev, [key]: !prev[key] }))}
                    aria-label={isVisible ? "Hide password" : "Show password"}
                    className="fams-password-eye"
                  >
                    {isVisible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            );
          })}
          <PasswordHints password={pwForm.new} again={pwForm.confirm} minLen={minPassword} current={needsCurrentPassword ? pwForm.current : undefined} />
          <div>
            <button type="submit" disabled={pwLoading} className="fams-btn fams-btn-primary">
              {pwLoading ? "Saving…" : needsCurrentPassword ? "Change password" : "Set password"}
            </button>
          </div>
        </form>
      </Card>

      {canManageMfa && (
        <Card>
          <CardHeader
            title="Two-step sign-in"
            description="Ask for a code from an authenticator app as well as your password."
          />
          <div className="fams-settings-card-body space-y-4">
            {currentUser?.mfaEnrollmentSuggested && !mfaEnabled && (
              <InfoBox type="warning">
                Your company asks for two-step sign-in. Set up an authenticator app below.
              </InfoBox>
            )}
            <p className="text-sm text-[var(--muted)] flex items-center gap-2">
              Status
              <span className={`fams-chip ${mfaEnabled ? "is-in" : "is-out"}`}>
                {mfaEnabled ? "On" : "Off"}
              </span>
            </p>
            {!mfaEnabled && !mfaSecret && (
              <button
                type="button"
                disabled={mfaLoading}
                onClick={handleMfaSetup}
                className="fams-btn fams-btn-primary"
              >
                {mfaLoading ? "Starting…" : "Set up two-step sign-in"}
              </button>
            )}
            {mfaSecret && (
              <form onSubmit={handleMfaEnable} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="fams-settings-label">Secret key</label>
                  <p className="font-mono text-sm break-all bg-[var(--gray-50)] border border-[var(--border)] rounded-[var(--radius)] px-3 py-2">
                    {mfaSecret}
                  </p>
                  {mfaOtpauth && (
                    <p className="fams-settings-hint break-all">
                      Or add via URI: {mfaOtpauth}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="fams-settings-label">
                    Confirm with 6-digit code
                  </label>
                  <TextInput
                    value={mfaOtp}
                    onChange={(v) =>
                      setMfaOtp(v.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="123456…"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={mfaLoading || mfaOtp.length !== 6}
                    className="fams-btn fams-btn-primary"
                  >
                    Turn on
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMfaSecret(null);
                      setMfaOtpauth(null);
                      setMfaOtp("");
                    }}
                    className="fams-btn fams-btn-outline"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {mfaEnabled && (
              <button
                type="button"
                disabled={mfaLoading}
                onClick={handleMfaDisable}
                className="fams-btn fams-btn-outline"
              >
                Turn off two-step sign-in
              </button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

// ── Section: Operational Rules ─────────────────────────────────────────────────

function OperationalSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const deductBreaks = settings.deductBreaks === "true";

  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="Working hours"
          description="Normal time and overtime follow each worker's assigned shift. A worker with no shift is treated as 9 am to 5 pm."
        />
        <div className="fams-settings-card-body fams-settings-grid fams-settings-grid-2">
          {[
            {
              label: "Paid lunch",
              value: settings.lunchBreakDuration,
              set: (v: string) => onSettingChange("lunchBreakDuration", v),
              suffix: "minutes",
            },
            {
              label: "Overtime starts after",
              value: settings.overtimeThreshold,
              set: (v: string) => onSettingChange("overtimeThreshold", v),
              suffix: "hours",
            },
            {
              label: "Warn when a break runs over by",
              value: settings.breakOvertimeAlert,
              set: (v: string) => onSettingChange("breakOvertimeAlert", v),
              suffix: "mins",
            },
            {
              label: "Late after the shift starts by",
              value: settings.gracePeriod ?? "10",
              set: (v: string) => onSettingChange("gracePeriod", v),
              suffix: "mins",
              hint: "Checking in within this counts from the shift start, with no pay cut. Later is marked Late.",
            },
            {
              label: "Left early if out before the end by",
              value: settings.earlyCheckout ?? "15",
              set: (v: string) => onSettingChange("earlyCheckout", v),
              suffix: "mins",
              hint: "Checking out within this before the shift ends counts as a full shift. Earlier is marked Left early.",
            },
          ].map(({ label, value, set, suffix, hint }) => (
            <div key={label} className="space-y-1.5">
              <label className="fams-settings-label">{label}</label>
              <NumberInput value={value} onChange={set} suffix={suffix} />
              {hint && <p className="text-xs text-[var(--muted)]">{hint}</p>}
            </div>
          ))}
        </div>

        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Don't pay lunch time"
            description="Lunch beyond the paid minutes is left out of pay. When off, all lunch is paid. Tea breaks are always paid."
            checked={deductBreaks}
            onChange={(v) => {
              const val = v ? "true" : "false";
              onSettingChange("deductBreaks", val);
              onSettingChange("payroll_deduct_breaks", val);
            }}
            last
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Weekly offs and holidays"
          description="Extra pay for working on a weekly off or a holiday, as a multiple of the daily wage. Overtime always uses each worker’s own overtime rate."
        />
        <div className="fams-settings-card-body fams-settings-grid fams-settings-grid-2">
          {[
            {
              label: "Weekly off pay",
              value: settings.weekendMultiplier || "1.5",
              set: (v: string) => onSettingChange("weekendMultiplier", v),
              suffix: "×",
              type: "number",
            },
            {
              label: "Holiday pay",
              value: settings.holidayMultiplier || "2.0",
              set: (v: string) => onSettingChange("holidayMultiplier", v),
              suffix: "×",
              type: "number",
            },
          ].map(({ label, value, set, suffix, type }) => (
            <div key={label} className="space-y-1.5">
              <label className="fams-settings-label">{label}</label>
              <div className="flex items-center border border-[var(--border)] rounded-[var(--radius)] overflow-hidden bg-white focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/10 transition-all duration-200">
                <input
                  type={type}
                  step={type === "number" ? "0.05" : undefined}
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm text-[var(--text)] bg-transparent border-none outline-none font-medium"
                />
                {suffix && (
                  <span className="px-3.5 py-2 text-xs font-semibold text-[var(--muted)] bg-[var(--gray-50)] border-l border-[var(--border)] select-none">
                    {suffix}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="border-t border-[var(--border)]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border)]">
            <div>
              <p className="text-sm font-semibold text-[var(--text)]">Weekly off days</p>
              <p className="text-xs text-[var(--muted)]">Work on these days gets the weekend multiplier.</p>
            </div>
            <select
              className="fams-input w-auto"
              aria-label="Weekly off days"
              value={settings.weekly_off_days ?? "0,6"}
              onChange={(e) => onSettingChange("weekly_off_days", e.target.value)}
            >
              <option value="0,6">Saturday and Sunday</option>
              {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, i) => (
                <option key={day} value={String(i)}>{day} only</option>
              ))}
              <option value="">No weekly off</option>
            </select>
          </div>
          <ToggleRow
            title="Pay extra for weekly off days"
            description="Work on a weekly off day is paid at the weekly off rate."
            checked={settings.weekendOT !== "false"}
            onChange={(v) => onSettingChange("weekendOT", v ? "true" : "false")}
          />
          <ToggleRow
            title="Pay extra on holidays"
            description="Work on a holiday is paid at the holiday rate. Add holidays on the Leave and holidays page."
            checked={settings.holidayPay !== "false"}
            onChange={(v) => onSettingChange("holidayPay", v ? "true" : "false")}
            last
          />
        </div>
      </Card>
    </div>
  );
}

// ── Section: Shift Configuration ──────────────────────────────────────────────

type ShiftForm = {
  name: string;
  startTime: string;
  endTime: string;
  capacity: string;
};
const emptyShiftForm = (): ShiftForm => ({
  name: "",
  startTime: "06:00",
  endTime: "14:00",
  capacity: "80",
});

function ShiftsSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [shiftModal, setShiftModal] = useState<{
    open: boolean;
    editing: Shift | null;
  }>({ open: false, editing: null });
  const [shiftForm, setShiftForm] = useState<ShiftForm>(emptyShiftForm());

  useEffect(() => {
    getShifts()
      .then(setShifts)
      .catch(() => {});
  }, []);

  const openAdd = () => {
    setShiftForm(emptyShiftForm());
    setShiftModal({ open: true, editing: null });
  };
  const openEdit = (s: Shift) => {
    setShiftForm({
      name: s.name,
      startTime: s.startTime,
      endTime: s.endTime,
      capacity: String(s.capacity),
    });
    setShiftModal({ open: true, editing: s });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const data = { ...shiftForm, capacity: Number(shiftForm.capacity) };
      if (shiftModal.editing) {
        await updateShift(shiftModal.editing.id, data);
        toast.success("Shift updated successfully");
      } else {
        await createShift(data);
        toast.success("Shift registered successfully");
      }
      setShiftModal({ open: false, editing: null });
      getShifts()
        .then(setShifts)
        .catch(() => {});
    } catch {
      toast.error("Failed to register shift credentials");
    }
  };

  const handleDelete = async (id: string) => {
    if (
      !confirm(
        "Are you absolutely sure? This will unassign workers from this active shift.",
      )
    )
      return;
    try {
      await deleteShift(id);
      toast.success("Shift archived successfully");
      getShifts()
        .then(setShifts)
        .catch(() => {});
    } catch {
      toast.error("Failed to unregister shift metadata");
    }
  };

  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="Shifts"
          description="Start and end times, and how many workers each shift needs."
          action={
            <button
              onClick={openAdd}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[var(--accent)] bg-[#EFF6FF] border border-[color-mix(in_srgb,var(--accent)_15%,var(--border))] hover:bg-[#DBEAFE] rounded-[var(--radius)] transition-all duration-150 cursor-pointer"
            >
              <Plus size={14} /> Add shift
            </button>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--gray-50)]">
                {[
                  "Shift",
                  "Start Time",
                  "End Time",
                  "Workers needed",
                  "Status",
                  "Actions",
                ].map((h) => (
                  <th
                    key={h}
                    className="text-left px-6 py-3.5 text-[10px] font-bold text-[var(--muted)] uppercase tracking-widest"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {shifts.map((s) => (
                <tr
                  key={s.id}
                  className="hover:bg-[var(--gray-50)] transition-colors"
                >
                  <td className="px-6 py-4 font-bold text-[var(--text)]">
                    {s.name}
                  </td>
                  <td className="px-6 py-4 text-[var(--muted)] font-mono text-xs">
                    {s.startTime}
                  </td>
                  <td className="px-6 py-4 text-[var(--muted)] font-mono text-xs">
                    {s.endTime}
                  </td>
                  <td className="px-6 py-4 text-[var(--muted)] font-semibold">
                    {s.capacity} workers
                  </td>
                  <td className="px-6 py-4">
                    <StatusBadge status="active" />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-4">
                      <button
                        onClick={() => openEdit(s)}
                        className="text-xs font-bold text-[var(--neutral)] hover:text-[var(--text)] bg-transparent border-none cursor-pointer transition-colors"
                      >
                        Configure
                      </button>
                      <button
                        onClick={() => handleDelete(s.id)}
                        className="text-xs font-bold text-[var(--danger)] hover:opacity-80 bg-transparent border-none cursor-pointer transition-colors"
                      >
                        Archive
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {shifts.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-8 text-center text-[var(--muted)] font-medium"
                  >
                    No active shifts registered in the database.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Capacity alerts"
          description="Warn on Today when a shift is nearly full."
        />
        <div className="fams-settings-card-body">
          <div className="space-y-1.5 max-w-xs">
            <label className="fams-settings-label">
              Warn when a shift is this full
            </label>
            <NumberInput
              value={settings.shiftCapacityAlertPct || "80"}
              onChange={(v) => onSettingChange("shiftCapacityAlertPct", v)}
              suffix="%"
            />
            <p className="fams-settings-hint">
              Shown on the Today screen.
            </p>
          </div>
        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Show this warning"
            description="Shown on the Today screen. Nothing is sent."
            checked={settings.shiftCapacityAlerts === "true"}
            onChange={(v) =>
              onSettingChange("shiftCapacityAlerts", v ? "true" : "false")
            }
            last
          />
        </div>
      </Card>

      {/* Roster Modal Container */}
      {shiftModal.open && (
        <div className="fams-settings-modal-overlay">
          <div className="fams-settings-modal">
            <div className="fams-settings-modal-header">
              <h2 className="text-base font-extrabold text-[var(--text)]">
                {shiftModal.editing
                  ? "Configure Shift Parameters"
                  : "Register Brand New Shift"}
              </h2>
              <button
                onClick={() => setShiftModal({ open: false, editing: null })}
                className="p-1 rounded-full text-[var(--muted)] hover:bg-[var(--gray-100)] hover:text-[var(--text)] transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="fams-settings-card-body space-y-4"
            >
              <div className="space-y-1.5">
                <label className="fams-settings-label">
                  Shift Identifier Name
                </label>
                <input
                  type="text"
                  required
                  value={shiftForm.name}
                  onChange={(e) =>
                    setShiftForm({ ...shiftForm, name: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 text-sm text-[var(--text)] border border-[var(--border)] rounded-[var(--radius)] bg-white focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/10 outline-none transition-all duration-200"
                  placeholder="e.g. Day Shift Alpha"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                {[
                  { label: "Start Time", key: "startTime" as const },
                  { label: "End Time", key: "endTime" as const },
                ].map(({ label, key }) => (
                  <div key={key} className="space-y-1.5">
                    <label className="fams-settings-label">{label}</label>
                    <input
                      type="time"
                      required
                      value={shiftForm[key]}
                      onChange={(e) =>
                        setShiftForm({ ...shiftForm, [key]: e.target.value })
                      }
                      className="w-full px-3.5 py-2 text-sm text-[var(--text)] border border-[var(--border)] rounded-[var(--radius)] bg-white focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/10 outline-none transition-all duration-200"
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <label className="fams-settings-label">
                  Workers needed
                </label>
                <input
                  type="number"
                  required
                  value={shiftForm.capacity}
                  onChange={(e) =>
                    setShiftForm({ ...shiftForm, capacity: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 text-sm text-[var(--text)] border border-[var(--border)] rounded-[var(--radius)] bg-white focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/10 outline-none transition-all duration-200"
                  placeholder="e.g. 100"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShiftModal({ open: false, editing: null })}
                  className="flex-1 py-2.5 text-[var(--neutral)] border border-[var(--border)] hover:bg-[var(--gray-50)] font-bold text-sm rounded-[var(--radius)] cursor-pointer transition-colors animate-fade-in"
                >
                  Discard Changes
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-bold text-sm rounded-[var(--radius)] cursor-pointer transition-all duration-150"
                >
                  Save Shift Details
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Section: Role Permissions ──────────────────────────────────────────────────

function PermissionsSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const rows: {
    key: string;
    title: string;
    description: string;
    tag?: { label: string; color: "green" | "amber" | "red" | "blue" };
    settingKey: keyof SystemSettings;
  }[] = [
    {
      key: "viewSalary",
      settingKey: "perm_supervisor_salary_view",
      title: "See wages and salary",
      description: "The Salary report and each worker's pay rates.",
      tag: { label: "Sensitive", color: "amber" },
    },
    {
      key: "viewDirectory",
      settingKey: "perm_supervisor_worker_view",
      title: "See the worker list",
      description: "Open the Workers page and search it.",
    },
    {
      key: "enrollWorkers",
      settingKey: "perm_supervisor_enroll_workers",
      title: "Add workers and register faces",
      description: "Create workers and take their face photos.",
    },
    {
      key: "deleteWorkers",
      settingKey: "perm_supervisor_worker_delete",
      title: "Remove workers",
      description: "Take a worker off the list and delete their face data.",
      tag: { label: "Destructive", color: "red" },
    },
    {
      key: "approveCorrections",
      settingKey: "perm_supervisor_correction_approve",
      title: "Approve corrections",
      description: "Accept or reject changes to check-in and check-out times.",
    },
    {
      key: "recordLeave",
      settingKey: "perm_supervisor_leave",
      title: "Record leave",
      description: "Give workers paid or unpaid leave, and remove it. Only admins add holidays.",
      tag: { label: "Sensitive", color: "amber" },
    },
    {
      key: "payItems",
      settingKey: "perm_supervisor_pay_items",
      title: "Add bonus and deductions",
      description: "Change what a worker is paid for a month. They must also be able to see salaries.",
      tag: { label: "Sensitive", color: "amber" },
    },
    {
      key: "manageShifts",
      settingKey: "perm_supervisor_manage_shifts",
      title: "Change shifts",
      description: "Edit shift times and the number of workers needed.",
    },
    {
      key: "exportPayroll",
      settingKey: "perm_supervisor_export_payroll",
      title: "Download salary files",
      description: "Make and download the month's salary file.",
      tag: { label: "Sensitive", color: "amber" },
    },
    {
      key: "viewAuditLog",
      settingKey: "perm_supervisor_view_audit",
      title: "See the audit log",
      description: "The record of every change made in FAMS.",
    },
  ];

  const getChecked = (row: (typeof rows)[0]) =>
    settings[row.settingKey] === "true";
  const handleChange = (row: (typeof rows)[0], val: boolean) =>
    onSettingChange(row.settingKey, val ? "true" : "false");
  const enabledCount = rows.filter((r) => getChecked(r)).length;

  return (
    <Card>
      <CardHeader
        title="What supervisors can do"
        description="Admins can always do everything."
        action={
          <span className="text-xs font-semibold text-[var(--muted)] bg-[var(--gray-100)] border border-[var(--border)] px-3 py-1 rounded-full">
            {enabledCount} of {rows.length} allowed
          </span>
        }
      />
      <div className="divide-y divide-[var(--border)]">
        {rows.map((row, i) => (
          <ToggleRow
            key={row.key}
            title={row.title}
            description={row.description}
            checked={getChecked(row)}
            onChange={(v) => handleChange(row, v)}
            tag={row.tag}
            last={i === rows.length - 1}
          />
        ))}
      </div>
    </Card>
  );
}

// ── Section: AI & Kiosk ────────────────────────────────────────────────────────

function AIKioskSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const confidence = clampThreshold(settings.ai_threshold);

  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="Face matching"
          description="How strict the tablet is when it matches a face."
        />
        <div className="p-6 space-y-6">
          <div className="p-4 bg-[var(--gray-50)] border border-[var(--border)] rounded-[8px] space-y-4">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[var(--neutral)] uppercase tracking-wide">
                Match strictness
              </label>
              <input
                type="number"
                min={0.3}
                max={0.6}
                step={0.01}
                value={confidence.toFixed(2)}
                onChange={(e) =>
                  onSettingChange("ai_threshold", e.target.value)
                }
                className="w-16 px-2 py-1 text-sm text-center border border-[var(--border)] bg-white font-mono font-bold rounded-lg outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/10 transition-all"
              />
            </div>
            <div className="flex items-center gap-4">
              <span className="text-xs font-mono font-bold text-[var(--muted)] select-none">
                0.30
              </span>
              <input
                type="range"
                min={0.3}
                max={0.6}
                step={0.01}
                value={confidence}
                onChange={(e) =>
                  onSettingChange("ai_threshold", e.target.value)
                }
                className="flex-1 h-1.5 rounded-lg bg-[var(--gray-200)] cursor-pointer accent-[var(--accent)] focus:outline-none"
              />
              <span className="text-xs font-mono font-bold text-[var(--muted)] select-none">
                0.60
              </span>
            </div>
            <div className="flex justify-between fams-settings-hint font-medium">
              <span>Strict: fewer wrong matches</span>
              <span>Relaxed: fewer missed faces</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="fams-settings-label">
                Face finder
              </label>
              <SelectInput
                value={settings.ai_model || "ssd_mobilenet"}
                onChange={(v) => onSettingChange("ai_model", v)}
                options={[
                  {
                    value: "ssd_mobilenet",
                    label: "Accurate (recommended)",
                  },
                  {
                    value: "tiny_face",
                    label: "Fast, for older tablets",
                  },
                ]}
              />
              <p className="fams-settings-hint">
                Use Fast only if the tablet struggles.
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="fams-settings-label">
                Look for a face every
              </label>
              <NumberInput
                value={settings.ai_scan_interval || "800"}
                onChange={(v) => onSettingChange("ai_scan_interval", v)}
                suffix="ms"
              />
            </div>
            <div className="space-y-1.5">
              <label className="fams-settings-label">
                Tries when sending a check-in
              </label>
              <NumberInput
                value={settings.ai_auto_retry || "3"}
                onChange={(v) => onSettingChange("ai_auto_retry", v)}
                suffix="tries"
              />
              <p className="fams-settings-hint">
                Before it saves the check-in for later or shows an error.
              </p>
            </div>
          </div>

        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="One person at a time"
            description="Ignore the scan when more than one face is in view, and ask for one person."
            checked={settings.ai_multiface_alert !== "false"}
            onChange={(v) =>
              onSettingChange("ai_multiface_alert", v ? "true" : "false")
            }
          />
          <ToggleRow
            title="Require blink and head turn"
            description="Before a punch, the worker blinks and turns their head as asked, within 15 seconds. Makes it much harder to use a photo or a video."
            checked={settings.ai_liveness_enabled !== "false"}
            onChange={(v) =>
              onSettingChange("ai_liveness_enabled", v ? "true" : "false")
            }
          />
          <div className="px-5 py-4 space-y-1.5">
            <label className="fams-settings-label">Keep punch photos</label>
            <NumberInput
              value={settings.snapshot_retention_days || "60"}
              onChange={(v) => onSettingChange("snapshot_retention_days", v)}
              suffix="days"
            />
            <p className="fams-settings-hint">
              Every punch stores an encrypted photo for review. Unreviewed punches are accepted when their photo expires.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Tablet screen and camera"
          description="Camera quality and when the screen sleeps."
        />
        <div className="fams-settings-card-body fams-settings-grid fams-settings-grid-2">
          <div className="space-y-1.5">
            <label className="fams-settings-label">
              Camera quality
            </label>
            <SelectInput
              value={settings.kiosk_camera_res || "720p"}
              onChange={(v) => onSettingChange("kiosk_camera_res", v)}
              options={[
                { value: "480p", label: "Low, for older tablets" },
                { value: "720p", label: "Medium (recommended)" },
                { value: "1080p", label: "High, for newer tablets" },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <label className="fams-settings-label">
              Sleep when nobody is there for
            </label>
            <NumberInput
              value={settings.kiosk_idle_timeout || "30"}
              onChange={(v) => onSettingChange("kiosk_idle_timeout", v)}
              suffix="secs"
            />
            <p className="fams-settings-hint">
              Double-tap the screen to wake it.
            </p>
          </div>
          <div className="space-y-1.5">
            <label className="fams-settings-label">Screen off after</label>
            <NumberInput
              value={settings.kiosk_screen_off_min || "5"}
              onChange={(v) => onSettingChange("kiosk_screen_off_min", v)}
              suffix="mins"
            />
            <p className="fams-settings-hint">
              Keeps the display on this long after sleeping, then lets the tablet turn it off.
              Needs HTTPS. Over plain HTTP the tablet's own screen timeout applies and ignores
              faces, so set it long (about 30 minutes) or the display may go off mid-queue.
            </p>
          </div>
        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Keep working without internet"
            description="Save check-ins on the tablet when the internet drops, and send them when it is back."
            checked={settings.kiosk_offline_mode === "true"}
            onChange={(v) =>
              onSettingChange("kiosk_offline_mode", v ? "true" : "false")
            }
            last
          />
        </div>

      </Card>
    </div>
  );
}

// ── Section: Biometric & Enrollment ─────────────────────────────────────────

function BiometricSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="Registering a face"
          description="How many photos are taken when a worker is registered."
        />
        <div className="fams-settings-card-body fams-settings-grid fams-settings-grid-2">
          <div className="space-y-1.5">
            <label className="fams-settings-label">Photos per worker</label>
            <NumberInput
              value={settings.bio_enrollment_samples || "5"}
              onChange={(v) => onSettingChange("bio_enrollment_samples", v)}
              suffix="photos"
            />
            <p className="fams-settings-hint">
              Between 3 and 8. More photos match better.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Keeping face data"
          description="How long face data is kept for workers who have left."
        />
        <div className="fams-settings-card-body space-y-4">
          <div className="space-y-1.5 pt-2">
            <label className="fams-settings-label">
              Keep for
            </label>
            <NumberInput
              value={settings.bio_retention_days || "365"}
              onChange={(v) => onSettingChange("bio_retention_days", v)}
              suffix="days"
            />
            <p className="fams-settings-hint">
              After a worker is removed.
            </p>
          </div>
        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Delete face data automatically"
            description="Delete a removed worker's face data after the period above."
            checked={settings.bio_auto_delete === "true"}
            onChange={(v) =>
              onSettingChange("bio_auto_delete", v ? "true" : "false")
            }
          />
          <ToggleRow
            title="Record face data use"
            description="Add an audit log entry whenever face data is read or changed."
            checked={settings.bio_audit_access === "true"}
            onChange={(v) =>
              onSettingChange("bio_audit_access", v ? "true" : "false")
            }
            last
          />
        </div>
      </Card>

    </div>
  );
}

/** The list of allowed networks, with the addresses seen so nobody has to look one up. */
function AllowedNetworks({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [seen, setSeen] = useState<Awaited<ReturnType<typeof getNetworks>> | null>(null);
  useEffect(() => {
    getNetworks().then(setSeen).catch(() => {});
  }, []);
  const listed = value.split(/[\n,]/).map((l) => l.trim());
  const rows = [
    { label: "Tablet, last check-in", item: seen?.tablet },
    { label: "Tablet, last refused", item: seen?.refused },
    { label: "This device, now", item: seen?.here },
  ].filter((r) => r.item?.network);

  return (
    <div className="px-6 pt-4 pb-6 space-y-3 animate-fade-in">
      {rows.map(({ label, item }) => (
        <div key={label} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            <span className="text-[var(--muted)]">{label}: </span>
            <span className="font-mono break-all">{item!.address}</span>
            {item!.at && <span className="text-[var(--muted)]"> ({new Date(item!.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })})</span>}
          </span>
          {listed.includes(item!.network!) ? (
            <span className="fams-chip is-in">On the list</span>
          ) : (
            <button
              type="button"
              className="fams-btn fams-btn-outline"
              aria-label={`Add ${item!.network}`}
              onClick={() => onChange([...listed.filter(Boolean), item!.network!].join("\n"))}
            >
              Add
            </button>
          )}
        </div>
      ))}
      <div className="space-y-1.5">
        <label className="fams-settings-label" htmlFor="allowed-networks">Allowed network addresses, one per line</label>
        <textarea
          id="allowed-networks"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          className="w-full px-3.5 py-2.5 text-sm font-mono text-[var(--text)] border border-[var(--border)] rounded-[var(--radius)] bg-white outline-none resize-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/10"
          placeholder="203.0.113.7"
        />
      </div>
      <InfoBox type="warning">
        Many internet providers change your address from time to time. When that happens the tablet is refused until you add the new
        address here. Ask your provider for a fixed address first.
      </InfoBox>
      <p className="fams-settings-hint">
        Check-ins saved without internet are sent when the tablet is back on an allowed network.
      </p>
    </div>
  );
}

// ── Section: Security & Auth ───────────────────────────────────────────────────

function SecuritySection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const handleRegenerateKioskToken = async () => {
    if (!confirm("Regenerate kiosk token? All kiosk devices must reload settings."))
      return;
    try {
      const res = await regenerateKioskToken();
      onSettingChange("sec_kiosk_token", res.token);
      localStorage.setItem("fams_kiosk_token", res.token);
      toast.success("Kiosk token regenerated — other tablets must unlock again");
    } catch (err: any) {
      toast.error(err.message || "Failed to regenerate token");
    }
  };

  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="Sign-in limits"
          description="How long people stay signed in, and what happens after wrong passwords."
        />
        <div className="fams-settings-card-body fams-settings-grid fams-settings-grid-2">
          {[
            {
              label: "Stay signed in for",
              value: settings.sec_jwt_expiry || "480",
              set: (v: string) => onSettingChange("sec_jwt_expiry", v),
              suffix: "mins",
              hint: "Then sign in again.",
            },
            {
              label: "Wrong passwords allowed",
              value: settings.sec_lockout_attempts || "5",
              set: (v: string) => onSettingChange("sec_lockout_attempts", v),
              suffix: "attempts",
              hint: "In a row, before the account is locked.",
            },
            {
              label: "Locked for",
              value: settings.sec_lockout_duration || "15",
              set: (v: string) => onSettingChange("sec_lockout_duration", v),
              suffix: "mins",
              hint: "Then they can try again.",
            },
            {
              label: "Shortest password",
              value: settings.sec_password_min_len || "12",
              set: (v: string) => onSettingChange("sec_password_min_len", v),
              suffix: "chars",
              hint: "For new and changed passwords.",
            },
          ].map(({ label, value, set, suffix, hint }) => (
            <div key={label} className="space-y-1.5">
              <label className="fams-settings-label">{label}</label>
              <NumberInput value={value} onChange={set} suffix={suffix} />
              <p className="fams-settings-hint">{hint}</p>
            </div>
          ))}
        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Require two-step sign-in"
            description="Admins and supervisors must use a code from an authenticator app. Anyone who has not set it up is asked to, before they can do anything else. Set up your own first, under My account."
            checked={settings.sec_mfa_enabled === "true"}
            onChange={(v) =>
              onSettingChange("sec_mfa_enabled", v ? "true" : "false")
            }
            tag={{ label: "Recommended", color: "amber" }}
            last
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Allowed networks"
          description="Accept check-ins only from your factory's internet connection."
        />
        <div className="border-t-0">
          <ToggleRow
            title="Only allow these networks"
            description="A tablet on any other internet connection is refused, and the refusal is in the audit log."
            checked={settings.sec_network_lock === "true"}
            onChange={(v) =>
              onSettingChange("sec_network_lock", v ? "true" : "false")
            }
            last={settings.sec_network_lock !== "true"}
          />
          {settings.sec_network_lock === "true" && (
            <AllowedNetworks
              value={settings.sec_ip_list ?? ""}
              onChange={(v) => onSettingChange("sec_ip_list", v)}
            />
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Tablet key"
          description="The key your entrance tablets use. Making a new one signs every tablet out until an admin signs in on it again."
        />
        <div className="fams-settings-card-body space-y-4">
          <div className="space-y-1.5">
            <label className="fams-settings-label">Current key</label>
            <input
              readOnly
              value={settings.sec_kiosk_token || "••••••••"}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-[var(--muted)] border border-[var(--border)] rounded-[var(--radius)] bg-[var(--gray-50)]"
            />
          </div>
          <button
            type="button"
            onClick={handleRegenerateKioskToken}
            className="fams-btn fams-btn-outline"
          >
            Make a new key
          </button>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Audit log"
          description="Every change to attendance, pay and settings is recorded on the Audit log page."
        />
        <ToggleRow
          title="Allow downloading the audit log"
          description="Lets admins download the full record as a file."
          checked={settings.audit_export_enabled !== "false"}
          onChange={(v) => onSettingChange("audit_export_enabled", v ? "true" : "false")}
        />
        <div className="px-5 py-4 flex justify-end">
          <button type="button" onClick={() => exportAuditArchive().catch((e) => toast.error(e.message))} className="fams-btn fams-btn-outline">
            <Download size={14} /> Download audit log
          </button>
        </div>
      </Card>
    </div>
  );
}

// ── Section: Notifications ─────────────────────────────────────────────────────

function NotificationsSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const channel = settings.notif_channel || "webhook";

  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="How alerts are sent"
          description="By email, to a chat app, or both."
        />
        <div className="fams-settings-card-body space-y-5">
          <div className="space-y-1.5">
            <label className="fams-settings-label">Send alerts by</label>
            <SelectInput
              value={channel === "push" || channel === "sms" ? "webhook" : channel}
              onChange={(v) => onSettingChange("notif_channel", v)}
              options={[
                { value: "email", label: "Email" },
                { value: "webhook", label: "Chat app (Slack or Teams)" },
                { value: "all", label: "Email and chat app" },
                { value: "none", label: "Don't send alerts" },
              ]}
            />
            <p className="fams-settings-hint">
              Email needs the mail server set up on the FAMS server.
            </p>
          </div>

          {(channel === "email" || channel === "all") && (
            <div className="space-y-1.5 animate-fade-in">
              <label className="fams-settings-label">
                System Email Recipients
              </label>
              <TextInput
                value={settings.notif_email || ""}
                onChange={(v) => onSettingChange("notif_email", v)}
                placeholder="ops@company.com"
              />
              <p className="fams-settings-hint">
                Separate addresses with commas.
              </p>
            </div>
          )}

          {(channel === "webhook" || channel === "all") && (
            <div className="space-y-1.5 animate-fade-in">
              <label className="fams-settings-label">
                Chat app link
              </label>
              <TextInput
                value={settings.notif_webhook_url || ""}
                onChange={(v) => onSettingChange("notif_webhook_url", v)}
                placeholder="https://hooks.slack.com/services/..."
              />
            </div>
          )}
        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Quiet hours"
            description="No alerts are sent during these hours, and they are not sent later. What happened still shows in FAMS."
            checked={settings.notif_quiet_hours === "true"}
            onChange={(v) =>
              onSettingChange("notif_quiet_hours", v ? "true" : "false")
            }
            last={settings.notif_quiet_hours !== "true"}
          />
          {settings.notif_quiet_hours === "true" && (
            <div className="px-6 pb-6 grid grid-cols-2 gap-4 animate-fade-in">
              {[
                {
                  label: "From",
                  value: settings.notif_quiet_start || "22:00",
                  key: "notif_quiet_start" as const,
                },
                {
                  label: "To",
                  value: settings.notif_quiet_end || "06:00",
                  key: "notif_quiet_end" as const,
                },
              ].map(({ label, value, key }) => (
                <div key={label} className="space-y-1.5">
                  <label className="fams-settings-label">{label}</label>
                  <input
                    type="time"
                    value={value}
                    onChange={(e) => onSettingChange(key, e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm text-[var(--text)] border border-[var(--border)] rounded-[var(--radius)] bg-white outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/10 transition-all duration-200"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="What to alert on"
          description="Choose the events that send an alert."
        />
        <div className="divide-y divide-[var(--border)]">
          <ToggleRow
            title="Overtime"
            description="A worker goes past their overtime start."
            checked={settings.notif_overtime_alert === "true"}
            onChange={(v) =>
              onSettingChange("notif_overtime_alert", v ? "true" : "false")
            }
          />
          <ToggleRow
            title="Missed check-out"
            description="A shift ends and a worker never checked out."
            checked={settings.notif_missed_punch === "true"}
            onChange={(v) =>
              onSettingChange("notif_missed_punch", v ? "true" : "false")
            }
          />
          <ToggleRow
            title="Failed face check"
            description="Notify supervisors when the kiosk refuses a punch after three failed checks."
            checked={settings.notif_spoof_attempt !== "false"}
            onChange={(v) =>
              onSettingChange("notif_spoof_attempt", v ? "true" : "false")
            }
            tag={{ label: "Security", color: "red" }}
          />
          <ToggleRow
            title="Wrong passwords"
            description="Someone keeps entering a wrong password."
            checked={settings.notif_login_failed === "true"}
            onChange={(v) =>
              onSettingChange("notif_login_failed", v ? "true" : "false")
            }
            tag={{ label: "Security", color: "red" }}
          />
          <ToggleRow
            title="Face registered"
            description="A worker's face is registered."
            checked={settings.notif_enrollment === "true"}
            onChange={(v) =>
              onSettingChange("notif_enrollment", v ? "true" : "false")
            }
          />
          <ToggleRow
            title="Salary file ready"
            description="A month's salary file has been made."
            checked={settings.notif_payroll_ready === "true"}
            onChange={(v) =>
              onSettingChange("notif_payroll_ready", v ? "true" : "false")
            }
          />
          <ToggleRow
            title="Shift short of workers"
            description="Half an hour after a shift starts, too few of the workers it needs are in. Sent once a day for each shift."
            checked={settings.notif_low_capacity === "true"}
            onChange={(v) =>
              onSettingChange("notif_low_capacity", v ? "true" : "false")
            }
            last={settings.notif_low_capacity !== "true"}
          />
          {settings.notif_low_capacity === "true" && (
            <div className="px-6 pb-6 space-y-1.5 animate-fade-in">
              <label className="fams-settings-label">
                Alert when fewer than this many are in
              </label>
              <NumberInput
                value={settings.notif_capacity_pct || "80"}
                onChange={(v) => onSettingChange("notif_capacity_pct", v)}
                suffix="%"
              />
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

// ── Section: Payroll & Export ──────────────────────────────────────────────────

function PayrollSection({
  settings,
  onSettingChange,
}: {
  settings: SystemSettings;
  onSettingChange: (key: keyof SystemSettings, val: string) => void;
}) {
  const [exportHistory, setExportHistory] = useState<PayrollExportRecord[]>([]);
  const [exportMonth, setExportMonth] = useState(new Date().toISOString().slice(0, 7));

  const loadExports = () => {
    getPayrollExports()
      .then(setExportHistory)
      .catch(() => {});
  };

  useEffect(() => {
    loadExports();
  }, []);

  const handleExportNow = async () => {
    try {
      const created = await createPayrollExport({
        month: exportMonth,
        period: exportMonth,
        format: "csv",
        finalize: true,
      });
      toast.success(`Payroll CSV generated for ${created.period}`);
      loadExports();
      await downloadPayrollExport(created.id);
    } catch (err: any) {
      toast.error(err.message || "Failed to export payroll");
    }
  };

  return (
    <div className="fams-settings-stack">
      <Card>
        <CardHeader
          title="Salary rules"
          description="The flat tax is a simple deduction, not PF or ESI."
        />
        <div className="fams-settings-card-body fams-settings-grid fams-settings-grid-2">
          <div className="space-y-1.5">
            <label className="fams-settings-label">Pay period</label>
            <SelectInput
              value={settings.payroll_period || "monthly"}
              onChange={(v) => onSettingChange("payroll_period", v)}
              options={[
                { value: "weekly", label: "Weekly cycle" },
                { value: "biweekly", label: "Bi-weekly (14-day)" },
                { value: "semimonthly", label: "Semi-monthly (15/16-day)" },
                { value: "monthly", label: "Monthly" },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <label className="fams-settings-label">
              Round times to
            </label>
            <SelectInput
              value={settings.payroll_rounding || "nearest_15"}
              onChange={(v) => onSettingChange("payroll_rounding", v)}
              options={[
                { value: "exact", label: "Exact (no rounding)" },
                { value: "nearest_5", label: "Nearest 5 minutes" },
                { value: "nearest_15", label: "Nearest 15 minutes" },
                { value: "nearest_30", label: "Nearest 30 minutes" },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <label className="fams-settings-label">
              Currency
            </label>
            <SelectInput
              value={settings.payroll_currency || "INR"}
              onChange={(v) => onSettingChange("payroll_currency", v)}
              options={[
                { value: "INR", label: "INR — Indian Rupee (₹)" },
                { value: "USD", label: "USD — United States Dollar ($)" },
                { value: "EUR", label: "EUR — Euro (€)" },
                { value: "GBP", label: "GBP — Pound (£)" },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <label className="fams-settings-label">Flat tax</label>
            <NumberInput
              value={settings.payroll_tax_rate || "0"}
              onChange={(v) => onSettingChange("payroll_tax_rate", v)}
              suffix="%"
            />
          </div>
        </div>
        <div className="border-t border-[var(--border)]">
          <ToggleRow
            title="Pay overtime"
            description="When off, overtime hours are still shown but not paid."
            checked={settings.payroll_include_overtime !== "false"}
            onChange={(v) =>
              onSettingChange("payroll_include_overtime", v ? "true" : "false")
            }
            last
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Salary files"
          description="Making a file finalises that month, so its hours can't be changed until you unfinalise it on the Salary screen."
        />
        <div className="px-6 py-4 border-b border-[var(--border)] flex flex-wrap gap-3 items-end">
          <div className="space-y-1.5">
            <label className="fams-settings-label">Month to export</label>
            <input
              type="month"
              value={exportMonth}
              onChange={(e) => setExportMonth(e.target.value)}
              className="fams-input w-auto"
            />
          </div>
          <button
            onClick={handleExportNow}
            className="fams-btn fams-btn-primary"
          >
            <Download size={14} /> Export &amp; finalize CSV
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--gray-50)]">
                {[
                  "Month",
                  "Made on",
                  "Format",
                  "Workers",
                  "Status",
                  "",
                ].map((h) => (
                  <th
                    key={h}
                    className="text-left px-6 py-3.5 text-[10px] font-bold text-[var(--muted)] uppercase tracking-widest"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {exportHistory.map((r) => (
                <tr
                  key={r.id}
                  className="hover:bg-[var(--gray-50)] transition-colors"
                >
                  <td className="px-6 py-4 font-bold text-[var(--text)]">
                    {r.period}
                  </td>
                  <td className="px-6 py-4 text-[var(--muted)] font-mono text-xs">
                    {new Date(r.generatedAt).toLocaleString()}
                  </td>
                  <td className="px-6 py-4 text-[var(--muted)] font-semibold">
                    {r.format}
                  </td>
                  <td className="px-6 py-4 text-[var(--muted)]">
                    {r.workerCount} workers
                  </td>
                  <td className="px-6 py-4">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                      {r.status}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <button
                      onClick={() => downloadPayrollExport(r.id).catch((e) => toast.error(e.message))}
                      className="text-xs font-bold text-[var(--accent)] hover:text-[var(--accent-hover)] bg-transparent border-none cursor-pointer transition-colors"
                    >
                      Download
                    </button>
                  </td>
                </tr>
              ))}
              {exportHistory.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-8 text-center text-[var(--muted)] font-medium"
                  >
                    No salary files yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ── Section: Danger Zone ───────────────────────────────────────────────────────

function DangerSection({
  onFactoryReset,
}: {
  onFactoryReset: () => Promise<void>;
}) {
  const [factoryResetShow, setFactoryResetShow] = useState(false);
  const [purgeDescriptorsShow, setPurgeDescriptorsShow] = useState(false);
  const [purgeAuditShow, setPurgeAuditShow] = useState(false);

  const handlePurgeDescriptors = async () => {
    try {
      const res = await purgeDescriptors();
      toast.success(res.message || "Face descriptors successfully purged");
      setPurgeDescriptorsShow(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to purge face descriptors");
    }
  };

  const handlePurgeAudit = async () => {
    try {
      const res = await purgeAudit();
      toast.success(res.message || "Audit logs successfully purged");
      setPurgeAuditShow(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to purge audit logs");
    }
  };

  const actions = [
    {
      title: "Delete all attendance and workers",
      description:
        "Removes workers, check-ins, corrections and salary records. Staff accounts and settings stay.",
      buttonLabel: "Delete all",
      show: factoryResetShow,
      setShow: setFactoryResetShow,
      warning:
        "All historical attendance files and manual corrections will be permanently deleted from database structures.",
      onConfirm: async () => {
        await onFactoryReset();
        setFactoryResetShow(false);
      },
    },
    {
      title: "Delete all face data",
      description:
        "Every worker will need to register their face again.",
      buttonLabel: "Delete face data",
      show: purgeDescriptorsShow,
      setShow: setPurgeDescriptorsShow,
      warning:
        "Every staff member must present physically for roster scanning. System cameras will reject access attempts.",
      onConfirm: handlePurgeDescriptors,
    },
    {
      title: "Clear the audit log",
      description:
        "Removes the record of changes. You may be required by law to keep it.",
      buttonLabel: "Clear audit log",
      show: purgeAuditShow,
      setShow: setPurgeAuditShow,
      warning:
        "Consult a legal compliance officer. Most labor regulations require keeping operational audit trails for 2–7 years.",
      onConfirm: handlePurgeAudit,
    },
  ];

  return (
    <Card className="border-[color-mix(in_srgb,var(--danger)_25%,var(--border))]">
      <CardHeader
        title="Delete data"
        description="Each of these deletes data for good."
        titleStyle={{ color: "#e11d48" }}
      />
      <div className="divide-y divide-[var(--border)]">
        {actions.map((a) => (
          <div
            key={a.title}
            className="p-6 hover:bg-rose-50/5 transition-colors"
          >
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-6">
              <div>
                <p className="text-sm font-bold text-[var(--text)] leading-snug">
                  {a.title}
                </p>
                <p className="text-xs text-[var(--muted)] mt-1 leading-normal">
                  {a.description}
                </p>
              </div>
              {!a.show ? (
                <button
                  onClick={() => a.setShow(true)}
                  className="fams-danger-action px-4 py-2 text-xs font-bold text-[var(--danger)] border border-[color-mix(in_srgb,var(--danger)_25%,var(--border))] hover:bg-[color-mix(in_srgb,var(--danger)_6%,var(--surface))] bg-white rounded-[var(--radius)] transition-all cursor-pointer whitespace-nowrap shrink-0 sm:self-center"
                >
                  {a.buttonLabel}
                </button>
              ) : (
                <div className="flex gap-2 shrink-0 sm:self-center">
                  <button
                    onClick={() => a.setShow(false)}
                    className="px-4 py-2 text-xs font-bold text-[var(--neutral)] border border-[var(--border)] hover:bg-[var(--gray-50)] bg-white rounded-[var(--radius)] transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={a.onConfirm}
                    className="px-4 py-2 text-xs font-bold text-white bg-[var(--danger)] hover:opacity-90 rounded-[var(--radius)] transition-all cursor-pointer"
                  >
                    Confirm Execution
                  </button>
                </div>
              )}
            </div>
            {a.show && (
              <div className="mt-4 animate-fade-in">
                <InfoBox type="warning">{a.warning}</InfoBox>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ── Section: Floor Kiosk (PWA) ─────────────────────────────────────────────────

function DeviceHealthPanel() {
  const [devices, setDevices] = useState<DeviceHealthRecord[]>([]);
  const [checkedAt, setCheckedAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const report = await getDeviceHealth();
        if (!active) return;
        setDevices(report.devices);
        setCheckedAt(report.checkedAt);
        setError('');
      } catch {
        if (active) setError('Could not check tablet status. Try again shortly.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  const labels = { healthy: 'Reporting', waiting: 'Waiting to sync', sync_problem: 'Sync problem', not_reporting: 'Not reporting' };
  return <Card>
    <CardHeader title="Tablet status" description="Shows when each entrance tablet last reported and whether punches are waiting." />
    <div className="fams-settings-card-body space-y-3">
      {loading && <p className="fams-settings-hint">Checking tablets…</p>}
      {error && <p className="fams-alert fams-alert-warning" role="alert">{error}</p>}
      {!loading && devices.length === 0 && !error && <p className="fams-settings-hint">No entrance tablet has reported yet.</p>}
      {devices.map((device) => {
        const status = deviceHealthStatus(device, checkedAt);
        return <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3 last:border-0 last:pb-0">
          <div>
            <p className="text-sm font-semibold text-[var(--text)]">{device.name}</p>
            <p className="text-xs text-[var(--muted)]">{device.lastSeenAt ? `Last report ${formatDeviceLastSeen(device.lastSeenAt)}` : 'No report yet'} · {device.pendingQueueSize} waiting punch{device.pendingQueueSize === 1 ? '' : 'es'}</p>
          </div>
          <span className={`fams-flag ${status === 'healthy' ? 'fams-flag-success' : 'fams-flag-warning'}`}>{labels[status]}</span>
        </div>;
      })}
      <p className="fams-settings-hint">A tablet marked “Not reporting” may be off, offline, or have the kiosk closed. Check the tablet before clearing any saved punches.</p>
    </div>
  </Card>;
}

function TerminalsSection() {
  const kioskUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/kiosk`
      : "/kiosk";

  const copyKioskUrl = () => {
    navigator.clipboard.writeText(kioskUrl);
    toast.success("Kiosk URL copied");
  };

  return (
    <div className="fams-settings-stack">
      <DeviceHealthPanel />
      <Card>
        <CardHeader
          title="Install on this device"
          description="Put FAMS on the tablet home screen like an app."
        />
        <div className="fams-settings-card-body space-y-3">
          <PwaInstallButton variant="settings" />
          <p className="fams-settings-hint">
            Best on the tablet itself: open this page in Chrome over HTTPS, then tap the button.
            On iPad use Share → Add to Home Screen.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Floor attendance kiosk"
          description="Open this address on the tablet and add it to the home screen. Nothing to install from an app store."
        />
        <div className="fams-settings-card-body space-y-5">
          <InfoBox type="info">
            Open <span className="font-mono font-semibold">/kiosk</span> on each
            factory tablet. The installed icon launches straight into the scanner.
          </InfoBox>

          <ol className="space-y-3 text-sm text-[var(--text)] list-decimal pl-5">
            <li>Open the address below on the tablet, in Chrome or Safari.</li>
            <li>On the factory Wi-Fi it starts by itself. Anywhere else, an admin signs in once with Google on the tablet.</li>
            <li>Add it to the home screen, so it opens straight into the check-in screen.</li>
          </ol>

          <div className="flex flex-wrap gap-2 pt-1 items-center">
            <button
              type="button"
              onClick={copyKioskUrl}
              className="flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-[var(--neutral)] border border-[var(--border)] hover:bg-[var(--gray-100)] bg-white rounded-[var(--radius)] transition-all cursor-pointer"
            >
              <Copy size={13} /> Copy kiosk URL
            </button>
            <a
              href="/kiosk"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-[var(--radius)] transition-all no-underline"
            >
              <ExternalLink size={13} /> Open kiosk
            </a>
          </div>

          <p className="fams-settings-hint font-mono break-all">{kioskUrl}</p>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Install on a tablet"
          description="Chrome on Android or Safari on iPad."
        />
        <div className="fams-settings-card-body space-y-4 text-sm text-[var(--muted)] leading-relaxed">
          <div>
            <p className="font-bold text-[var(--text)] mb-1">Android (Chrome)</p>
            <p>
              Open the kiosk URL → menu → <em>Install app</em> or{" "}
              <em>Add to Home screen</em>. Launch from the home-screen icon for a
              full-screen, app-like scanner.
            </p>
          </div>
          <div>
            <p className="font-bold text-[var(--text)] mb-1">iPad (Safari)</p>
            <p>
              Open the kiosk URL → Share → <em>Add to Home Screen</em>. Use the
              home-screen icon so the kiosk runs without Safari chrome.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ── Root Component ─────────────────────────────────────────────────────────────

export function Settings() {
  const { user: currentUser, logout, updateUser: updateAuthUser } = useAuth();

  // The open section lives in the address, so the main menu can link to each one
  const location = useLocation();
  const navigate = useNavigate();
  const active: Section = sectionFromSearch(location.search);
  const setActive = (id: Section) => navigate(settingsHref(id));
  const [settings, setSettings] = useState<SystemSettings>({
    teaBreakDuration: "15",
    lunchBreakDuration: "30",
    breakOvertimeAlert: "5",
    overtimeThreshold: "10",
    deductBreaks: "true",
    perm_supervisor_salary_view: "true",
    perm_supervisor_worker_view: "true",
    perm_supervisor_worker_delete: "false",
    perm_supervisor_correction_approve: "true",
    ai_threshold: "0.55",
  });
  const [saved, setSaved] = useState(false);
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  useEffect(() => {
    getSettings()
      .then((s) => {
        setSettings(s);
        if (s.sec_kiosk_token) {
          localStorage.setItem("fams_kiosk_token", s.sec_kiosk_token);
        }
      })
      .catch(() => {});
  }, []);

  const handleSettingChange = (key: keyof SystemSettings, value: string) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSaveStatus("idle");
  };

  const handleSave = async () => {
    setSaveStatus("saving");
    try {
      await saveSettings(settings);
      setSaveStatus("saved");
      setSaved(true);
      if (settings.sec_kiosk_token) {
        localStorage.setItem("fams_kiosk_token", settings.sec_kiosk_token);
      }
      toast.success("Settings saved");
      setTimeout(() => {
        setSaveStatus("idle");
        setSaved(false);
      }, 2500);
    } catch (err: any) {
      setSaveStatus("error");
      toast.error(err.message || "Settings could not be saved. Try again.");
    }
  };

  const handleFactoryReset = async () => {
    if (
      !confirm(
        "WARNING: This will permanently delete ALL workers, attendance logs, corrections, and salary records. Staff accounts and rules will be preserved. Are you absolutely sure?",
      )
    )
      return;
    const verify = prompt('Type "RESET" to confirm:');
    if (verify !== "RESET") {
      toast.info("Factory reset cancelled.");
      return;
    }
    try {
      await factoryReset();
      toast.success(
        "System has been factory reset and is ready for production!",
      );
    } catch (err: any) {
      toast.error(err.message || "Factory reset failed");
    }
  };

  const panels: Record<Section, React.ReactNode> = {
    profile: (
      <ProfileSection
        currentUser={currentUser}
        logout={logout}
        updateAuthUser={updateAuthUser}
        minPassword={Number(settings?.sec_password_min_len) || 12}
      />
    ),
    operational: (
      <OperationalSection
        settings={settings}
        onSettingChange={handleSettingChange}
      />
    ),
    shifts: (
      <ShiftsSection
        settings={settings}
        onSettingChange={handleSettingChange}
      />
    ),
    permissions: (
      <span data-tour="settings-permissions">
        <PermissionsSection
          settings={settings}
          onSettingChange={handleSettingChange}
        />
        <div className="mt-5"><SignIns me={currentUser?.id} /></div>
      </span>
    ),
    ai_kiosk: (
      <AIKioskSection
        settings={settings}
        onSettingChange={handleSettingChange}
      />
    ),
    biometric: (
      <BiometricSection
        settings={settings}
        onSettingChange={handleSettingChange}
      />
    ),
    security: (
      <span data-tour="settings-security">
        <SecuritySection
          settings={settings}
          onSettingChange={handleSettingChange}
        />
      </span>
    ),
    notifications: (
      <NotificationsSection
        settings={settings}
        onSettingChange={handleSettingChange}
      />
    ),
    payroll: (
      <PayrollSection
        settings={settings}
        onSettingChange={handleSettingChange}
      />
    ),
    danger: (
      <span data-tour="settings-danger">
        <DangerSection onFactoryReset={handleFactoryReset} />
      </span>
    ),
    terminals: <TerminalsSection />,
    backup: <BackupSettings />,
  };

  const activeItem = navGroups
    .flatMap((g) => g.items)
    .find((i) => i.id === active)!;
  const activeGroup = navGroups.find((g) => g.items.some((i) => i.id === active))!.label;
  const showSaveButton =
    active !== "danger" &&
    active !== "profile" &&
    active !== "backup" &&
    active !== "terminals";

  return (
    <div className="fams-settings-layout">
      <div className="fams-settings-body">
        <aside
          id="settings-nav"
          data-tour="settings-nav"
          className="fams-settings-nav"
        >
          <div className="fams-settings-nav-head">
            <p className="fams-settings-nav-head-title">Settings</p>
          </div>

          <nav className="fams-settings-nav-scroll" aria-label="Settings sections">
            {navGroups.map((group) => (
              <div key={group.label} className="fams-settings-nav-group">
                {group.label && <p className="fams-settings-nav-group-label">{group.label}</p>}
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActive(item.id)}
                    className="fams-settings-nav-item"
                    data-active={active === item.id}
                    aria-current={active === item.id ? "page" : undefined}
                    data-danger={item.danger || undefined}
                    ref={active === item.id ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
                  >
                    <span className="fams-settings-nav-icon">{item.icon}</span>
                    <span className="flex-1 truncate">{item.label}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>

        </aside>

        <main className="fams-settings-main">
          <div id="settings-card" className="fams-settings-content">
            <div className="fams-settings-hero">
              <div className="min-w-0">
                <p className="fams-settings-crumb">Settings<ChevronRight size={14} aria-hidden="true" />{activeGroup}</p>
                <h1 className="fams-settings-hero-title">{activeItem.label}</h1>
                <p className="fams-settings-hero-desc">{sectionMeta[active]}</p>
              </div>
              {saved && (
                <span className="fams-settings-saved ml-auto shrink-0">
                  <CheckCircle2 size={16} /> Saved
                </span>
              )}
            </div>

            <div className="fams-settings-stack">{panels[active]}</div>

            {showSaveButton && (
              <div className="fams-settings-save-bar">
                <button
                  type="button"
                  onClick={() => {
                    if (confirm("Reset all unsaved changes to saved values?")) {
                      getSettings()
                        .then(setSettings)
                        .catch(() => {});
                      toast.info("Reverted to saved settings");
                    }
                  }}
                  className="fams-btn fams-btn-outline"
                >
                  <RotateCcw size={13} /> Reset
                </button>

                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saveStatus === "saving"}
                  className="fams-btn fams-btn-primary"
                >
                  <Save size={14} />
                  {saveStatus === "saving" ? "Saving…" : "Save changes"}
                </button>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
