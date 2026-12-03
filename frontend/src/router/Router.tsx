import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { canonicalPath, isCredentialRoute, matchRoute, type Route } from './routes';

/**
 * A small router on the History API: real URLs, the back button, and no dependency.
 *
 * - `navigate()` only accepts same-origin relative paths, so a bug elsewhere cannot send people off-site.
 * - Each history entry remembers how deep it is, so `back(fallback)` can tell "there is a previous page
 *   in this app" from "this tab was opened straight onto a link".
 * - It never puts anything into a URL by itself. Routes with a credential in the path (a room code,
 *   an invite token) get `noindex` and a neutral title.
 */

export interface NavigateOptions {
  replace?: boolean;
}

interface RouterApi {
  /** pathname + hash, e.g. "/u/alice#top" */
  path: string;
  route: Route;
  navigate: (to: string, opts?: NavigateOptions) => void;
  /** Go to the previous page of this app, or to `fallback` when there is none. */
  back: (fallback: string) => void;
}

const Ctx = createContext<RouterApi | null>(null);

/* ---- the location store -------------------------------------------------------------------- */

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(fn: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('popstate', emit);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) window.removeEventListener('popstate', emit);
  };
}

const getSnapshot = () => location.pathname + location.search + location.hash;
const getServerSnapshot = () => '/';

const depth = (): number => {
  const s = history.state as { iw?: unknown } | null;
  return typeof s?.iw === 'number' ? s.iw : 0;
};

/** Same-origin relative paths only: "/x" yes; "//host", "/\\host", "https://host", "javascript:" no. */
// eslint-disable-next-line no-control-regex
const LOCAL_PATH = /^\/(?![/\\])[^\u0000-\u001f\u007f\\]*$/;

function go(to: string, replace: boolean): void {
  if (!LOCAL_PATH.test(to)) {
    console.warn('router: refused to navigate to a non-local path');
    return;
  }
  const url = new URL(to, location.origin);
  if (url.origin !== location.origin) return;
  const route = matchRoute(url.pathname);
  const canon = canonicalPath(route);
  const target = (canon ?? url.pathname) + url.search + url.hash;
  if (target === getSnapshot() && !replace) return; // already here
  const d = depth();
  if (replace) history.replaceState({ iw: d }, '', target);
  else history.pushState({ iw: d + 1 }, '', target);
  emit();
}

/* ---- page meta (title and robots) ------------------------------------------------------------ */

const TITLES: Partial<Record<Route['name'], string>> = {
  home: 'Infinite World',
  login: 'Sign in · Infinite World',
  signup: 'Create account · Infinite World',
  game: 'Game room · Infinite World',
  studio: 'Starship Studio · Infinite World',
  'lab-chain': 'Chain Security Lab · Infinite World',
  'lab-ai': 'AI Lab · Infinite World',
  'lab-trace': 'Trace Lab · Infinite World',
  chat: 'Lab chat · Infinite World',
  invite: 'Invitation · Infinite World',
  settings: 'Settings · Infinite World',
  admin: 'Admin · Infinite World',
  notfound: 'Not found · Infinite World',
};

function applyMeta(route: Route): void {
  // Credential pages get a neutral title: the tab title ends up in history, bookmarks and screen shares.
  document.title = route.name === 'profile' ? `${route.username} · Infinite World` : (TITLES[route.name] ?? 'Infinite World');
  let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (isCredentialRoute(route)) {
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = 'noindex, nofollow';
  } else if (robots) {
    robots.remove();
  }
}

/* ---- provider ---------------------------------------------------------------------------------- */

export function RouterProvider({ children }: { children: ReactNode }) {
  const path = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const pathname = path.split(/[?#]/, 1)[0]!;
  const route = useMemo(() => matchRoute(pathname), [pathname]);

  // The first entry has no depth yet. Mark it, and rewrite a sloppy URL (/r/abcde) to its canonical form.
  useEffect(() => {
    if (typeof (history.state as { iw?: unknown } | null)?.iw !== 'number') history.replaceState({ iw: 0 }, '');
    const canon = canonicalPath(matchRoute(location.pathname));
    if (canon && canon !== location.pathname.replace(/(.)\/$/, '$1')) {
      history.replaceState(history.state, '', canon + location.search + location.hash);
      emit();
    }
  }, []);

  useEffect(() => {
    applyMeta(route);
  }, [route]);

  // A new page starts at the top; an in-page #anchor scrolls to its target instead.
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    else window.scrollTo({ top: 0 });
  }, [pathname]);

  const navigate = useCallback((to: string, opts?: NavigateOptions) => go(to, Boolean(opts?.replace)), []);
  const back = useCallback((fallback: string) => {
    if (depth() > 0) history.back();
    else go(fallback, true);
  }, []);

  const api = useMemo<RouterApi>(() => ({ path, route, navigate, back }), [path, route, navigate, back]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useRouter(): RouterApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useRouter must be used inside <RouterProvider>');
  return v;
}

/* ---- Link --------------------------------------------------------------------------------------- */

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
  replace?: boolean;
}

/** A real <a href>, so "open in new tab" and "copy link" work, with in-app navigation on a plain click. */
export function Link({ to, replace, onClick, children, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target === '_blank') return;
    e.preventDefault();
    navigate(to, { replace });
  };
  return (
    <a href={to} onClick={handle} {...rest}>
      {children}
    </a>
  );
}
