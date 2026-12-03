import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { socketUrl } from './api';

const PING_MS = 15_000;
// No word from the server this long after a ping or an action: the socket is dead, even if it still looks open.
const REPLY_WAIT_MS = 6_000;
const CONNECT_WAIT_MS = 10_000;
const MAX_BACKOFF_MS = 8_000;
// Actions tapped while offline wait for the connection, but not forever.
const QUEUE_MAX = 8;
const QUEUE_MAX_AGE_MS = 60_000;
// Server messages that end the session: stop reconnecting.
const TERMINAL = new Set(['fatal', 'join_error', 'kicked', 'left']);

// An unanswered action is only sent again if the game is still where it was when the player tapped.
const stateKey = (s) => (s ? `${s.phase}:${s.round?.no ?? 0}` : '');

/**
 * Keeps one WebSocket to the room's Durable Object open: says hello with our
 * token, applies every `state` push, and reconnects with backoff (also as soon
 * as the tab becomes visible / the network comes back — phones suspend sockets).
 * A heartbeat notices sockets that died without closing. Actions are numbered
 * and acknowledged by the room; ones sent into a dead socket (or while offline)
 * are sent again after reconnecting, unless the game has moved on.
 *
 * status: 'connecting' | 'open' | 'reconnecting' | 'ended'
 * ended:  the terminal server message ({type, code?, message}) once the session is over
 */
export function useRoomSocket(code, session) {
  const [state, setState] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [ended, setEnded] = useState(null);
  const [clockOffset, setClockOffset] = useState(0);
  const wsRef = useRef(null);
  const readyRef = useRef(false); // the current socket has delivered its first state
  const keyRef = useRef('');
  const queueRef = useRef([]); // actions the room hasn't acknowledged yet
  const seqRef = useRef(0);
  const probeRef = useRef(null);

  const token = session?.token;
  const name = session?.name;

  useEffect(() => {
    if (!code || !token) return undefined;
    let stopped = false;
    let attempt = 0;
    let heard = 0; // messages received, to tell whether a probe was answered
    let retryTimer = null;
    let pingTimer = null;
    let replyTimer = null;

    const transmit = (ws, a) => ws.send(JSON.stringify({ type: a.type, ...a.data, n: a.n }));

    const gone = (ws) => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      readyRef.current = false;
      clearInterval(pingTimer);
      clearTimeout(replyTimer);
      if (stopped) return;
      setStatus('reconnecting');
      const delay = Math.min(500 * 2 ** attempt, MAX_BACKOFF_MS);
      attempt += 1;
      retryTimer = setTimeout(connect, delay);
    };

    // Give up on a socket that has stopped answering; don't wait for the browser to notice.
    const drop = (ws) => {
      if (wsRef.current !== ws) return;
      ws.onopen = ws.onmessage = ws.onclose = null;
      try {
        ws.close();
      } catch {
        // already closed
      }
      gone(ws);
    };

    // Ping, and expect to hear something back soon.
    const probe = (ws) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const before = heard;
      ws.send('ping');
      clearTimeout(replyTimer);
      replyTimer = setTimeout(() => {
        if (heard === before) drop(ws);
      }, REPLY_WAIT_MS);
    };
    probeRef.current = probe;

    // First state on a new socket: send what the room never acknowledged, if it still applies.
    const flush = (ws) => {
      const now = Date.now();
      const fresh = queueRef.current.filter((a) => now - a.at < QUEUE_MAX_AGE_MS);
      if (fresh.length < queueRef.current.length) toast.error("Reconnected, but your earlier tap wasn't sent. Try again.");
      queueRef.current = fresh.filter((a) => a.key === keyRef.current);
      for (const a of queueRef.current) transmit(ws, a);
    };

    function connect() {
      clearTimeout(retryTimer);
      const existing = wsRef.current;
      if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) return;

      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const ws = new WebSocket(socketUrl(code));
      wsRef.current = ws;
      readyRef.current = false;
      clearTimeout(replyTimer);
      replyTimer = setTimeout(() => drop(ws), CONNECT_WAIT_MS);

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'hello', token, name }));
        probe(ws);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => probe(ws), PING_MS);
      };

      ws.onmessage = (event) => {
        heard += 1;
        if (event.data === 'pong') return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'state') {
          attempt = 0;
          keyRef.current = stateKey(msg);
          setClockOffset(msg.serverNow - Date.now());
          setState(msg);
          setStatus('open');
          if (!readyRef.current) {
            readyRef.current = true;
            flush(ws);
          }
        } else if (msg.type === 'ack') {
          queueRef.current = queueRef.current.filter((a) => a.n !== msg.n);
        } else if (msg.type === 'error') {
          toast.error(msg.message);
        } else if (msg.type === 'notice') {
          toast(msg.message);
        } else if (TERMINAL.has(msg.type)) {
          stopped = true;
          queueRef.current = [];
          setEnded(msg);
          setStatus('ended');
        }
      };

      ws.onclose = () => gone(ws);
    }

    // Back in view / back online: check the socket really is alive, or reconnect right away.
    const wake = () => {
      if (stopped || document.visibilityState !== 'visible') return;
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        probe(ws);
        return;
      }
      attempt = 0;
      connect();
    };

    connect();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      clearTimeout(replyTimer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
      probeRef.current = null;
      queueRef.current = [];
      const ws = wsRef.current;
      wsRef.current = null;
      readyRef.current = false;
      ws?.close(1000, 'unmount');
    };
  }, [code, token, name]);

  const send = useCallback((type, data = {}) => {
    const action = { n: (seqRef.current += 1), type, data, key: keyRef.current, at: Date.now() };
    queueRef.current = [...queueRef.current.slice(1 - QUEUE_MAX), action];
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !readyRef.current) {
      toast('Reconnecting… this will send when you’re back online.', { id: 'queued' });
      return false;
    }
    ws.send(JSON.stringify({ type, ...data, n: action.n }));
    probeRef.current?.(ws); // if nothing comes back, the socket is dead: reconnect and resend
    return true;
  }, []);

  return { state, status, ended, send, clockOffset };
}
