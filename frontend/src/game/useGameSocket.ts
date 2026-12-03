import { useCallback, useEffect, useRef, useState } from "react";
import { wsUrl } from "./gameApi";
import type { ChatMsg, ClientMsgType, Hello, RtcSignal, StateView } from "./types";
import { getToken, refreshSession, subscribe } from "../session";

export type ConnStatus = "connecting" | "open" | "reconnecting" | "closed";

const MAX_RETRIES = 5;
// 1008 = policy violation (token expired / rate limit), 1013 = try again later (room full or closed)
const TYPING_MS = 3000;
const NO_RETRY = new Set([1000, 1008, 1013]);

export interface GameSocket {
  status: ConnStatus;
  state: StateView | null;
  chat: ChatMsg[];
  /** names of other players who are typing right now */
  typing: string[];
  /** server clock minus local clock, in ms; add it to Date.now() to get server time */
  skew: number;
  closeReason: string | null;
  authExpired: boolean;
  send: (type: ClientMsgType, payload?: unknown) => void;
  /** Subscribe to WebRTC signalling relayed by the server. Returns the unsubscribe function. */
  onRtc: (fn: (s: RtcSignal) => void) => () => void;
}

export function useGameSocket(code: string, token: string): GameSocket {
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [state, setState] = useState<StateView | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [typing, setTyping] = useState<string[]>([]);
  const [skew, setSkew] = useState(0);
  const [closeReason, setCloseReason] = useState<string | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const rtcSubs = useRef(new Set<(s: RtcSignal) => void>());
  // The token is read at connect time from a ref: when the session silently
  // refreshes every ~14 minutes the prop changes, and that must NOT drop the
  // player from a live game.
  const tokenRef = useRef(token);
  tokenRef.current = token;

  useEffect(() => {
    let stopped = false;
    let retries = 0;
    let timer: number | undefined;
    setState(null);
    setChat([]);
    setTyping([]);
    setCloseReason(null);
    setAuthExpired(false);

    // "x is typing..." entries expire by themselves, so a lost "stopped" message never sticks.
    const typingUntil = new Map<string, number>();
    const syncTyping = () => {
      const now = Date.now();
      for (const [n, t] of typingUntil) if (t <= now) typingUntil.delete(n);
      setTyping([...typingUntil.keys()]);
    };
    const dropTyping = (n: string) => {
      if (typingUntil.delete(n)) syncTyping();
    };
    const typingTimer = window.setInterval(() => typingUntil.size && syncTyping(), 500);

    const connect = () => {
      setStatus(retries ? "reconnecting" : "connecting");
      // The JWT travels as a WebSocket subprotocol, never in the URL (matches ws.go).
      const ws = new WebSocket(wsUrl(code), ["bearer", getToken() ?? tokenRef.current]);
      wsRef.current = ws;

      ws.onopen = () => {
        retries = 0;
        setStatus("open");
      };
      ws.onmessage = (ev: MessageEvent<string>) => {
        let msg: { type: string; payload: unknown };
        try {
          msg = JSON.parse(ev.data) as { type: string; payload: unknown };
        } catch {
          return;
        }
        if (msg.type === "state") {
          const st = msg.payload as StateView;
          setSkew(st.now - Date.now());
          setState(st);
        } else if (msg.type === "hello") {
          setChat(((msg.payload as Hello).chat ?? []).slice());
        } else if (msg.type === "chat") {
          const m = msg.payload as ChatMsg;
          setChat((c) => [...c.slice(-49), m]);
          dropTyping(m.from); // sending a message ends "typing..."
        } else if (msg.type === "react") {
          const r = msg.payload as { id: number; emoji: string; names: string[] | null };
          setChat((c) =>
            c.map((m) => {
              if (m.id !== r.id) return m;
              const reacts = { ...(m.reacts ?? {}) };
              if (r.names && r.names.length) reacts[r.emoji] = r.names;
              else delete reacts[r.emoji];
              return { ...m, reacts };
            }),
          );
        } else if (msg.type === "rtc") {
          const s = msg.payload as RtcSignal;
          if (s && typeof s.from === "string" && typeof s.sdp === "string") rtcSubs.current.forEach((fn) => fn(s));
        } else if (msg.type === "typing") {
          const who = (msg.payload as { name: string }).name;
          typingUntil.set(who, Date.now() + TYPING_MS);
          syncTyping();
        }
      };
      ws.onclose = (ev: CloseEvent) => {
        if (wsRef.current === ws) wsRef.current = null;
        if (stopped) return;
        if (ev.code === 1008 && ev.reason.includes("token")) {
          // The 15-minute access token ended mid-game. Renew the session and
          // rejoin; only a failed renewal counts as "signed out".
          void refreshSession().then((ok) => {
            if (stopped) return;
            if (ok) {
              retries = 0;
              connect();
            } else {
              setAuthExpired(true);
              setStatus("closed");
              setCloseReason("Your session has expired. Please sign in again.");
            }
          });
          return;
        }
        if (NO_RETRY.has(ev.code) || retries >= MAX_RETRIES) {
          setStatus("closed");
          setCloseReason(
            ev.reason || (ev.code === 1006 ? "Could not join this room. It may have closed." : `Disconnected (${ev.code})`),
          );
          return;
        }
        retries += 1;
        setStatus("reconnecting");
        timer = window.setTimeout(connect, Math.min(4000, 400 * 2 ** retries));
      };
    };

    connect();

    // Every time the session renews (about every 14 minutes) hand the new token
    // to the server over the open socket, so the game is never cut at expiry.
    // If the server cannot take it, the 1008 handler above reconnects instead.
    const unsubscribe = subscribe((s) => {
      const ws = wsRef.current;
      if (s && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "reauth", payload: s.token }));
    });

    // Leaving the route (or closing the tab) says goodbye properly: a clean 1000 close, so the server
    // frees the seat now instead of waiting for a ping to time out.
    const bye = () => {
      stopped = true;
      window.clearTimeout(timer);
      wsRef.current?.close(1000, "leaving");
      wsRef.current = null;
    };
    const onPageHide = (e: PageTransitionEvent) => {
      if (!e.persisted) bye();
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.removeEventListener("pagehide", onPageHide);
      unsubscribe();
      window.clearInterval(typingTimer);
      bye();
    };
  }, [code]);

  const send = useCallback((type: ClientMsgType, payload?: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, payload }));
  }, []);

  const onRtc = useCallback((fn: (s: RtcSignal) => void) => {
    rtcSubs.current.add(fn);
    return () => { rtcSubs.current.delete(fn); };
  }, []);

  return { status, state, chat, typing, skew, closeReason, authExpired, send, onRtc };
}
