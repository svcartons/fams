import { Component, ReactNode } from 'react';
import { reportError } from '../utils/report';

/** Without this a screen that fails to draw leaves a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    reportError(error, { crash: true });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="fams-page flex flex-col items-center justify-center gap-3 min-h-screen p-6 text-center">
        <p className="text-[15px] font-semibold text-[var(--text)]">Something went wrong on this screen.</p>
        <p className="text-[13px] text-[var(--muted)]">It has been reported.</p>
        <button type="button" className="fams-btn fams-btn-primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
