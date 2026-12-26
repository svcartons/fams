/** Public API of the payslips module. The page is loaded only when it is opened. */
export const loadPayslips = () => import('./PayslipsPage').then((m) => ({ default: m.PayslipsPage }));
