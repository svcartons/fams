/** Public API of the payslips module. Other code imports it only from here. */
export { default as payslipRoutes } from './routes';
export { makePayslips, type MadePayslips } from './service';
export { sharedPayslip } from './links';
