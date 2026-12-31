import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Login } from './components/Login';
import { GameRoom, createRoom, quickPlay } from './game';
import { Signup } from './components/Signup';
import { Welcome } from './onboarding/Welcome';
import { hasSeenWelcome } from './onboarding/profile';
import Home from './pages/Home';
import { useEngineStatus } from './hooks/useEngineStatus';
import Settings from './pages/Settings';
import Profile from './pages/Profile';
import PublicProfile from './pages/PublicProfile';
import ChatRoom from './pages/ChatRoom';
import Admin from './pages/Admin';
import { InvitePage } from './share/InvitePage';
import { NotFound } from './share/NotFound';
import { Logo } from './components/Logo';
import { AuthExpiredError, avatarUrl, getMe } from './components/profileApi';
import { SocialProvider, useSocial } from './social/SocialContext';
import { Ambient } from './sound';
import { MusicPlayer } from './music/MusicPlayer';
import Song from './pages/Song';
import { LazyBoundary } from './components/LazyBoundary';
import { CASE_LIST } from './trace-lab/catalog';
import { startLabSync, stopLabSync } from './labSync';
import { clearSession, getSession, logoutRemote, refreshSession, setSession, subscribe, type Session } from './session';
import { RouterProvider, useRouter, paths, isPublicRoute, rememberIntent, takeIntent, clearIntent, readNextParam, type ChatRoom as ChatRoomId } from './router';

// The labs and the studio are large, so each one is downloaded the first time it is opened.
const ChainSecurityLab = lazy(() => import('./game/chain-lab/ChainSecurityLab'));
const AILab = lazy(() => import('./ai-lab/AILab').then((m) => ({ default: m.AILab })));
const GooseJob = lazy(() => import('./heist/GooseJob'));
const TraceLab = lazy(() => import('./trace-lab/TraceLab'));
const TeardownBay = lazy(() => import('./teardown-lab/TeardownBay'));
const StudioLab = lazy(() => import('./studio/StudioLab').then((m) => ({ default: m.StudioLab })));

/** Where "Back to the lab" goes when the chat was opened straight from a link. */
const CHAT_PARENT: Record<ChatRoomId, string> = {
  'ai-deep-dive': paths.labAi(),
  'zeroday-websec': paths.labChain(),
  'trace-forensics': paths.labTrace(),
};

/**
 * The social layer (friends, presence, profile cards, DMs) wraps the whole signed-in app, and the router
 * wraps both: every page now has an address (see router/routes.ts), and the browser's Back and Forward
 * buttons, bookmarks and shared links all work.
 */
export default function App() {
  return (
    <RouterProvider>
      <SocialProvider>
        <AppInner />
      </SocialProvider>
    </RouterProvider>
  );
}

function AppInner() {
  // The session lives in memory (see session.ts). `booting` is true until we have
  // asked the server whether the refresh cookie still holds a valid login.
  const [session, setSessionState] = useState<Session | null>(getSession());
  const [booting, setBooting] = useState(true);
  // True once someone chose the plain one-page sign-up form instead of the welcome tour (this visit only).
  const [quickSignup, setQuickSignup] = useState(false);
  const token = session?.token ?? null;
  const username = session?.username ?? null;
  const signedIn = Boolean(token && username);

  const { route, path, navigate, back } = useRouter();

  // The bits of the profile Home needs (the picture).
  const [avatarVersion, setAvatarVersion] = useState(0);
  // Closing a Trace Lab case goes "back" only when the case was opened from the map in this session.
  const caseFromMap = useRef(false);

  useEffect(() => subscribe(setSessionState), []);

  // Lab progress follows the account: pulled before any lab reads its storage, pushed as it changes.
  const [labsFor, setLabsFor] = useState<string | null>(null);
  useEffect(() => {
    if (!username) {
      stopLabSync();
      setLabsFor(null);
      return;
    }
    let live = true;
    void startLabSync(username).then(() => live && setLabsFor(username));
    return () => {
      live = false;
    };
  }, [username]);

  // The "Join" shortcut on friends and profile cards opens the room's own address.
  const { setJoinHandler } = useSocial();
  useEffect(() => {
    setJoinHandler((code) => navigate(paths.game(code)));
    return () => setJoinHandler(null);
  }, [setJoinHandler, navigate]);

  // On load, resume the login from the HttpOnly refresh cookie (if there is one).
  useEffect(() => {
    void refreshSession().finally(() => setBooting(false));
  }, []);

  // Signed out on a page that needs an account: remember where they were going (in memory only;
  // router/intent.ts says why). The sign-in form is shown right here, so the URL stays as it is.
  useEffect(() => {
    if (booting || signedIn) return;
    if (route.name === 'login' || route.name === 'signup') {
      const next = readNextParam(location.search); // an ordinary page only, same-origin, and a real route
      if (next) rememberIntent(next);
    } else if (!isPublicRoute(route)) {
      rememberIntent(path);
    }
  }, [booting, signedIn, route, path]);

  // Just signed in: go where they were headed. On /login or /signup that means the remembered page or Home.
  // Anywhere else the URL already is the destination, so it only needs the memory cleared.
  useEffect(() => {
    if (!signedIn) return;
    const next = takeIntent();
    if (route.name === 'login' || route.name === 'signup') navigate(next ?? paths.home(), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  // The person chose to sign out: end the session, forget where they were, go Home.
  const handleLogout = useCallback(() => {
    void logoutRemote(); // ends this device's session on the server and clears the cookie
    clearIntent();
    clearSession();
    setAvatarVersion(0);
    navigate(paths.home(), { replace: true });
  }, [navigate]);

  // The server says the session is over (expired, revoked): same, but keep the page so signing in brings them back.
  // Clearing the session unmounts the room or studio, which closes its socket.
  const handleAuthExpired = useCallback(() => {
    rememberIntent(location.pathname + location.hash);
    void logoutRemote();
    clearSession();
    setAvatarVersion(0);
  }, []);

  // Load the profile picture once signed in. A 401 means the saved token is stale.
  useEffect(() => {
    if (!token || !username) return;
    let cancelled = false;
    getMe(token)
      .then((p) => {
        if (!cancelled) setAvatarVersion(p.avatar_version);
      })
      .catch((err) => {
        if (!cancelled && err instanceof AuthExpiredError) handleAuthExpired();
        // Any other failure (server down...) just leaves the initial-letter avatar.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, username]);

  const engineStatus = useEngineStatus(signedIn);

  // The server issues a fresh token when the username changes.
  const handleSessionChange = (newToken: string, newUser: string, expiresIn: number) => {
    setSession(newToken, newUser, expiresIn);
  };

  // Resuming a saved login: avoid flashing the login form while we check.
  if (booting) {
    return (
      <div className="min-h-screen bg-[#06050b] grid place-items-center" aria-busy="true" aria-label="Loading">
        <Logo size={64} animated />
      </div>
    );
  }

  // 1. Signed out: a 404 stays a 404 (it reveals nothing), everything else asks for a login.
  if (!token || !username) {
    if (route.name === 'notfound') return <NotFound onHome={() => navigate(paths.home())} />;
    // New people get the welcome tour: always on /signup, and on the front page the first time they ever visit.
    const welcome = (
      <Welcome
        onSignIn={() => navigate(paths.login())}
        onQuickForm={() => {
          setQuickSignup(true);
          navigate(paths.signup());
        }}
        onLaunch={(recommended) => {
          // Back to the page they were headed for (a room link, say), else the first mission the tour suggested.
          // The front page is what the "remember where they were" effect stores for a first visit, so it does not count.
          const next = takeIntent();
          navigate(next && next !== paths.home() ? next : recommended, { replace: true });
        }}
      />
    );
    if (route.name === 'signup') {
      if (!quickSignup) return welcome;
      return <Signup onSignupSuccess={() => navigate(paths.login())} onSwitchToLogin={() => navigate(paths.login())} />;
    }
    if (route.name === 'home' && !hasSeenWelcome()) return welcome;
    return (
      <Login
        onLoginSuccess={() => {
          /* Login already stored the session; App re-renders through subscribe() and the effect above moves on. */
        }}
        onSwitchToSignup={() => navigate(paths.signup())}
      />
    );
  }

  // Hold the page for a moment (a few seconds at most) until this account's saved progress has arrived.
  if (labsFor !== username) {
    return (
      <div className="min-h-screen bg-[#06050b] grid place-items-center" aria-busy="true" aria-label="Loading your progress">
        <Logo size={64} animated />
      </div>
    );
  }

  // 2. Signed in: the route decides what is on screen. Leaving a route unmounts its page, and every page
  //    that owns a socket (game, studio, chat, desk line) closes it in its own cleanup.
  //    The music player sits beside the page, not inside it, so the music keeps playing as you move around.
  const renderPage = () => {
  switch (route.name) {
    case 'login':
    case 'signup':
      return null; // the effect above is sending the person on; nothing to show

    case 'home':
      return (
        <Home
          username={username}
          engineStatus={engineStatus}
          onOpenLab={() => navigate(paths.labChain())}
          onOpenAILab={() => navigate(paths.labAi())}
          onOpenTrace={() => navigate(paths.labTrace())}
          onOpenTeardown={() => navigate(paths.labTeardown())}
          onOpenStudio={(code) => navigate(paths.studio(code))}
          onPlayMap={(mapId, isPrivate) => mapId === 'goose-job' ? Promise.resolve('GOOSE') : (isPrivate ? createRoom(token, mapId, true) : quickPlay(token, mapId))}
          onJoinCode={(code) => navigate(paths.game(code))}
          onLogout={handleLogout}
          onOpenProfile={() => navigate(paths.profile(username))}
          onOpenSettings={() => navigate(paths.settings())}
          avatarSrc={avatarUrl(username, avatarVersion)}
        />
      );

    case 'game':
      // 'GOOSE' is never a real room code (codes have no letter O)
      if (route.code === 'GOOSE') {
        return (
          <Suspense fallback={null}>
            <GooseJob token={token} onLeave={() => navigate(paths.home(), { replace: true })} />
          </Suspense>
        );
      }
      // key: going from one room to another is a new room, with its own socket
      return (
        <GameRoom
          key={route.code}
          code={route.code}
          token={token}
          onLeave={() => navigate(paths.home(), { replace: true })}
          onAuthExpired={handleAuthExpired}
        />
      );

    case 'studio':
      // No Ambient here: the studio is its own sound. Leaving it unmounts everything, including any recording.
      return (
        <StudioLab
          code={route.code}
          onCodeChange={(c, opts) => navigate(paths.studio(c), opts)}
          onExit={() => back(paths.home())}
          onAuthExpired={handleAuthExpired}
        />
      );

    case 'profile':
      if (route.username === username.toLowerCase()) {
        return (
          <Profile
            token={token}
            username={username}
            onBack={() => back(paths.home())}
            onOpenSettings={() => navigate(paths.settings())}
            onAuthExpired={handleAuthExpired}
            onSessionChange={handleSessionChange}
            onAvatarChange={setAvatarVersion}
          />
        );
      }
      return <PublicProfile key={route.username} name={route.username} onBack={() => back(paths.home())} />;

    case 'settings':
      // Back goes to wherever Settings was opened from: your profile, or Home.
      return (
        <Settings
          token={token}
          username={username}
          onBack={() => back(paths.home())}
          onLogout={handleLogout}
          onSessionChange={handleSessionChange}
          onOpenAdmin={() => navigate(paths.admin())}
        />
      );

    case 'admin':
      return <Admin token={token} username={username} onBack={() => back(paths.settings())} onAuthExpired={handleAuthExpired} />;

    case 'lab-chain':
      return (
        <>
          <Ambient scene="chain-lab" />
          <ChainSecurityLab username={username} onLeave={() => back(paths.home())} onDiscuss={() => navigate(paths.chat('zeroday-websec'))} />
        </>
      );

    case 'lab-ai':
      return (
        <>
          <Ambient scene="ai-lab" />
          <AILab username={username} onLeave={() => back(paths.home())} onDiscuss={() => navigate(paths.chat('ai-deep-dive'))} />
        </>
      );

    case 'lab-teardown':
      return (
        <>
          <Ambient scene="teardown-lab" />
          <TeardownBay username={username} onLeave={() => back(paths.home())} />
        </>
      );

    case 'lab-trace': {
      // An unknown case id is a 404, not an empty desk.
      if (route.caseId && !CASE_LIST.some((c) => c.id === route.caseId)) return <NotFound onHome={() => navigate(paths.labTrace(), { replace: true })} />;
      return (
        <>
          <Ambient scene="trace-lab" />
          <TraceLab
            username={username}
            token={token}
            caseId={route.caseId}
            onCaseChange={(id) => {
              if (id) {
                caseFromMap.current = route.caseId === null;
                navigate(paths.labTrace(id));
              } else if (caseFromMap.current) {
                caseFromMap.current = false;
                back(paths.labTrace());
              } else {
                navigate(paths.labTrace(), { replace: true });
              }
            }}
            onLeave={() => back(paths.home())}
            onDiscuss={() => navigate(paths.chat('trace-forensics'))}
            onAuthExpired={handleAuthExpired}
          />
        </>
      );
    }

    case 'chat':
      return (
        <ChatRoom
          key={route.room}
          room={route.room}
          username={username}
          backLabel="Back to the lab"
          onBack={() => back(CHAT_PARENT[route.room])}
        />
      );

    case 'song':
      return <Song key={route.id} id={route.id} onHome={() => navigate(paths.home())} />;

    case 'invite':
      // Once spent, the invite is replaced in the history by the room it opened, so the token is not left behind.
      return <InvitePage token={route.token} onJoin={(p) => navigate(p, { replace: true })} onHome={() => navigate(paths.home(), { replace: true })} />;

    default:
      return <NotFound onHome={() => navigate(paths.home())} />;
  }
  };

  return (
    <>
      <LazyBoundary key={route.name}>{renderPage()}</LazyBoundary>
      <MusicPlayer />
    </>
  );
}
