'use strict';

import { io } from 'socket.io-client';
import { GladeGatewayError } from '../errors/index.js';

export const GATEWAY_PATH = '/gateway';

/** Handshake rejections that retrying can never fix without a new token. */
const DEAD_TOKEN = /revoked|invalid or expired|missing access token/i;

/**
 * The realtime layer of glade.js: a thin wrapper around a Socket.IO client
 * connection to the Glade gateway. It authenticates the handshake with the
 * client's access token, transparently refreshes + reconnects when the token
 * expires, and forwards every server dispatch to a single handler.
 */
export class Gateway {
  /**
   * @param {object} opts
   * @param {string} opts.url Gateway origin.
   * @param {() => (string | null)} opts.getToken Returns the current access token.
   * @param {() => Promise<string | null>} opts.refresh Refreshes the token; returns the new one.
   * @param {(event: string, data: any) => void} opts.onDispatch Receives every server event.
   * @param {() => void} [opts.onConnect]
   * @param {(reason: string) => void} [opts.onDisconnect]
   * @param {(delay: number) => void} [opts.onReconnecting] A reconnect has been scheduled or started.
   * @param {(err: Error) => void} [opts.onError]
   * @param {(msg: string) => void} [opts.debug]
   * @param {object} [opts.ws] Extra socket.io-client options.
   * @param {number} [opts.heartbeatMs] Presence heartbeat interval; <=0 disables it.
   * @param {number} [opts.reconnectDelayMs] First backoff step after the server drops us.
   */
  constructor(opts) {
    this.url = opts.url;
    this.getToken = opts.getToken;
    this.refresh = opts.refresh;
    this.onDispatch = opts.onDispatch;
    this.onConnect = opts.onConnect ?? (() => {});
    this.onDisconnect = opts.onDisconnect ?? (() => {});
    this.onReconnecting = opts.onReconnecting ?? (() => {});
    this.onError = opts.onError ?? (() => {});
    this._debug = opts.debug ?? null;
    this.wsOptions = opts.ws ?? {};

    /** @type {import('socket.io-client').Socket | null} */
    this.socket = null;
    /** @type {string | null} The socket id assigned on connect. */
    this.id = null;
    this._refreshingHandshake = false;
    /** Consecutive handshake-refresh attempts, reset on a successful connect. */
    this._handshakeRefreshAttempts = 0;
    /** Cap on consecutive handshake refreshes to avoid a reconnect loop. */
    this._maxHandshakeRefresh = opts.maxHandshakeRefresh ?? 5;
    /** Presence heartbeat interval (ms); the server offlines us without it. */
    this._heartbeatMs = opts.heartbeatMs ?? 30_000;
    /** @type {ReturnType<typeof setInterval> | null} */
    this._heartbeatTimer = null;
    this._retryDelayMs = opts.reconnectDelayMs ?? 1_000;
    this._retries = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this._retryTimer = null;
  }

  /** Whether the underlying socket is currently connected. */
  get connected() {
    return Boolean(this.socket?.connected);
  }

  /**
   * Opens the gateway connection. Safe to call once; subsequent calls reconnect
   * the existing socket.
   */
  connect() {
    this.#clearRetry();
    if (this.socket) {
      if (!this.socket.connected) this.socket.connect();
      return;
    }

    this.#debug(`Connecting to ${this.url}`);
    const socket = io(this.url, {
      path: GATEWAY_PATH,
      withCredentials: true,
      auth: (cb) => cb({ token: this.getToken() }),
      ...this.wsOptions,
      autoConnect: false,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.id = socket.id;
      this._handshakeRefreshAttempts = 0;
      this.#debug(`Connected (socket ${this.id})`);
      this.#startHeartbeat();
      this.onConnect();
    });

    socket.on('disconnect', (reason) => {
      this.#debug(`Disconnected: ${reason}`);
      this.#stopHeartbeat();
      this.onDisconnect(reason);
      // socket.io-client never reconnects by itself after a server-side drop.
      if (reason === 'io server disconnect' && this.socket === socket) this.#scheduleRetry();
    });

    socket.io.on('reconnect_attempt', () => this.onReconnecting(0));

    socket.on('connect_error', (err) => {
      this.#onConnectError(socket, err).catch((e) => this.onError(e));
    });

    // Forward every server-sent event to the dispatch handler.
    socket.onAny((event, ...args) => {
      // Reset on `ready`, not `connect`: a server that drops during setup must still back off.
      if (event === 'ready') this._retries = 0;
      this.onDispatch(event, args.length <= 1 ? args[0] : args);
    });

    socket.connect();
  }

  /** Closes the gateway connection. */
  disconnect() {
    this.#clearRetry();
    this.#stopHeartbeat();
    this._retries = 0;
    this._handshakeRefreshAttempts = 0;
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      this.id = null;
      socket.disconnect();
    }
  }

  async #onConnectError(socket, err) {
    this.#debug(`connect_error: ${err.message}`);
    // `active` means socket.io is retrying on its own (network-level failure).
    if (socket.active) return this.onError(new GladeGatewayError(err.message));

    const deadToken = DEAD_TOKEN.test(err.message ?? '');
    if (!deadToken) {
      this.onError(new GladeGatewayError(err.message));
      return this.#scheduleRetry();
    }

    // An expired access token can be swapped for a fresh one, if we hold a refresh cookie.
    if (!this._refreshingHandshake && this._handshakeRefreshAttempts < this._maxHandshakeRefresh) {
      this._refreshingHandshake = true;
      this._handshakeRefreshAttempts += 1;
      try {
        const fresh = await this.refresh();
        if (this.socket !== socket) return;
        if (fresh) return void socket.connect();
      } finally {
        this._refreshingHandshake = false;
      }
    }
    this.onError(new GladeGatewayError(`Gateway auth failed: ${err.message}`, 'auth'));
  }

  #scheduleRetry() {
    this.#clearRetry();
    const base = Math.min(this._retryDelayMs * 2 ** this._retries, 30_000);
    const delay = Math.round(base * (1 + Math.random() * 0.3));
    this._retries += 1;
    this.#debug(`Reconnecting in ${delay}ms`);
    // Deliberately not unref'd: a bot must stay alive while waiting to reconnect.
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      this.socket?.connect();
    }, delay);
    this.onReconnecting(delay);
  }

  #clearRetry() {
    if (this._retryTimer) clearTimeout(this._retryTimer);
    this._retryTimer = null;
  }

  /** Periodically tell the server we're alive so it keeps us marked online. */
  #startHeartbeat() {
    this.#stopHeartbeat();
    if (!(this._heartbeatMs > 0)) return;
    this._heartbeatTimer = setInterval(() => {
      if (this.socket?.connected) this.socket.emit('presence:heartbeat');
    }, this._heartbeatMs);
    // Don't let the heartbeat keep the process alive on its own.
    if (typeof this._heartbeatTimer.unref === 'function') this._heartbeatTimer.unref();
  }

  #stopHeartbeat() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
  }

  /**
   * Emits an event to the server without waiting for an acknowledgement.
   * @param {string} event
   * @param {...any} args
   */
  send(event, ...args) {
    if (!this.socket) throw new GladeGatewayError('Gateway is not connected');
    this.socket.emit(event, ...args);
  }

  /**
   * Emits an event and resolves with the server's acknowledgement. Rejects with a
   * {@link GladeGatewayError} when the ack reports `ok: false` (e.g. rate limited)
   * or none arrives in time (code `timeout`).
   * @param {string} event
   * @param {any} [payload]
   * @param {number} [timeout=15000] ms before rejecting.
   * @returns {Promise<any>}
   */
  request(event, payload, timeout = 15_000) {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new GladeGatewayError('Gateway is not connected'));

      // socket.timeout() also drops a still-buffered packet, so a timed-out command is not sent later.
      const ack = (err, response) => {
        if (err) {
          reject(new GladeGatewayError(`Gateway request "${event}" timed out`, 'timeout'));
        } else if (response && response.ok === false) {
          // The server omits `code` only when the failure was its own, so it is worth retrying.
          reject(new GladeGatewayError(response.error || `"${event}" failed`, response.code ?? 'server_error'));
        } else {
          resolve(response);
        }
      };

      const emitter = this.socket.timeout(timeout);
      if (payload === undefined) emitter.emit(event, ack);
      else emitter.emit(event, payload, ack);
    });
  }

  #debug(msg) {
    this._debug?.(`[Gateway] ${msg}`);
  }
}

export default Gateway;
