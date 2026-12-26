/** A failed load, shown on the page so its tabs stay in reach. */
export const LoadError = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <p className="fams-alert fams-alert-warning mb-4" role="alert">
    {message} <button type="button" className="underline font-medium" onClick={onRetry}>Try again</button>
  </p>
);
