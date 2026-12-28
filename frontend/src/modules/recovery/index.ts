/** Public API of the recovery module. Its pages are loaded only when opened. */
export { EmailCard } from './EmailCard';
export { PasswordHints } from './PasswordHints';
export { SignIns } from './SignIns';
export const loadForgotPassword = () => import('./ForgotPassword').then((m) => ({ default: m.ForgotPassword }));
export const loadResetPassword = () => import('./ResetPassword').then((m) => ({ default: m.ResetPassword }));
export const loadConfirmEmail = () => import('./ConfirmEmail').then((m) => ({ default: m.ConfirmEmail }));
