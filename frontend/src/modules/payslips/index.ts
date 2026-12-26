/** Public API of the payslips module. The page is loaded only when it is opened. */
export const loadPayslips = () => import('./PayslipsPage').then((m) => ({ default: m.PayslipsPage }));
/** The worker's page behind a WhatsApp link. */
export const loadSharedPayslip = () => import('./SharedPayslip').then((m) => ({ default: m.SharedPayslip }));
