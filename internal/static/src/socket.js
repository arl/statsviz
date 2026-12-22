import { clamp } from "./utils.js";

export default class WebSocketClient {
  #uri;
  #initialTimeout;
  #timeout;
  #onConfig;
  #onData;

  /**
   * @param {string} uri           WebSocket URI
   * @param {Function} onConfig    callback(configData)
   * @param {Function} onData      callback(messageData)
   * @param {number} [initialTimeout=250]
   */
  constructor(uri, onConfig, onData, initialTimeout = 250) {
    this.#uri = uri;
    this.#initialTimeout = initialTimeout;
    this.#timeout = initialTimeout;
    this.#onConfig = onConfig;
    this.#onData = onData;
    this.#connect();
  }

  #connect() {
    const ws = new WebSocket(this.#uri);
    console.info(`WS connecting to ${this.#uri}`);

    ws.onclose = (ev) => {
      console.warn(`WS closed: ${ev.code}`);
      const delay = clamp((this.#timeout *= 2), 250, 5000);
      setTimeout(() => this.#connect(), delay);
    };

    ws.onerror = (err) => {
      console.error("WS error", err);
      ws.close();
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.event === "config") {
        // Reset the backoff only once the server has sent something: a socket
        // that opens and closes right away must not reset it.
        this.#timeout = this.#initialTimeout;
        this.#onConfig(msg.data);
      } else {
        this.#onData(msg.data);
      }
    };
  }
}
