import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { socketUrl } from './api';

const PING_MS = 20_000;
const MAX_BACKOFF_MS = 8_000;
// Server messages that end the session: stop reconnecting.
const TERMINAL = new Set(['fatal', 'join_error', 'kicked', 'left']);

/**
 * Keeps one WebSocket to the room's Durable Object open: says hello with our
 * token, applies every `state` push, and reconnects with backoff (also as soon
 * as the tab becomes visible / the network comes back — phones suspend sockets).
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

  const token = session?.token;
  const name = session?.name;

  useEffect(() => {
    if (!code || !token) return undefined;
    let stopped = false;
    let attempt = 0;
    let retryTimer = null;
    let pingTimer = null;

    const connect = () => {
      clearTimeout(retryTimer);
      const existing = wsRef.current;
      if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) return;

      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const ws = new WebSocket(socketUrl(code));
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        ws.send(JSON.stringify({ type: 'hello', token, name }));
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send('ping');
        }, PING_MS);
      };

      ws.onmessage = (event) => {
        if (event.data === 'pong') return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'state') {
          setClockOffset(msg.serverNow - Date.now());
          setState(msg);
          setStatus('open');
        } else if (msg.type === 'error') {
          toast.error(msg.message);
        } else if (msg.type === 'notice') {
          toast(msg.message);
        } else if (TERMINAL.has(msg.type)) {
          stopped = true;
          setEnded(msg);
          setStatus('ended');
        }
      };

      ws.onclose = () => {
        clearInterval(pingTimer);
        if (wsRef.current === ws) wsRef.current = null;
        if (stopped) return;
        setStatus('reconnecting');
        const delay = Math.min(500 * 2 ** attempt, MAX_BACKOFF_MS);
        attempt += 1;
        retryTimer = setTimeout(connect, delay);
      };
    };

    const reconnectNow = () => {
      if (stopped || document.visibilityState !== 'visible') return;
      attempt = 0;
      connect();
    };

    connect();
    document.addEventListener('visibilitychange', reconnectNow);
    window.addEventListener('online', reconnectNow);

    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      document.removeEventListener('visibilitychange', reconnectNow);
      window.removeEventListener('online', reconnectNow);
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close(1000, 'unmount');
    };
  }, [code, token, name]);

  const send = useCallback((type, data = {}) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      toast.error('Reconnecting… try again in a moment.');
      return false;
    }
    ws.send(JSON.stringify({ type, ...data }));
    return true;
  }, []);

  return { state, status, ended, send, clockOffset };
}
