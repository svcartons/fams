/** Public API of the review module. The page is loaded lazily from './pages/PunchReview'. */
export { useReviewCount } from './useReviewCount';
export const canReview = (role?: string) => role === 'admin' || role === 'supervisor';
export const loadPunchReview = () => import('./pages/PunchReview').then((m) => ({ default: m.PunchReview }));
export { incompleteDays } from './incompleteDays';
