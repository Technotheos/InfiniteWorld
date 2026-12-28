import { Component, Suspense, type ReactNode } from 'react';
import { Logo } from './Logo';

const Screen = ({ children, label, busy }: { children: ReactNode; label: string; busy?: boolean }) => (
  <div className="min-h-screen bg-[#06050b] grid place-items-center text-center px-6 text-[#eee9dc]" aria-busy={busy} aria-label={label}>
    {children}
  </div>
);

/**
 * Wraps pages that are downloaded on demand. Shows the logo while a page is on its way, and a way out if it
 * never arrives (the network dropped, or a new version was deployed and the old file is gone).
 * Give it a `key` per page so one failed page does not stick to the next.
 */
export class LazyBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <Screen label="Page failed to load">
          <div role="alert">
            <p className="mb-4">This page didn’t load. Check your connection, then reload.</p>
            <button type="button" className="rounded-full border border-current px-5 py-2" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </Screen>
      );
    }
    return (
      <Suspense fallback={<Screen label="Loading" busy><Logo size={64} animated /></Screen>}>{this.props.children}</Suspense>
    );
  }
}
