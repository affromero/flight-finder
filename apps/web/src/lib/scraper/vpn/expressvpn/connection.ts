import { createConnection } from 'node:net';

const API_URL = 'http://expressvpn:8000';
const PROXY_URL = 'socks5://expressvpn:1080';

export function expressVpnManaged(): boolean {
  return process.env.EXPRESSVPN_CONTROL_KEY !== undefined;
}

/** Only the dedicated service or a paired local fixture may receive the control key. */
export function expressVpnConnection(
  apiUrl = process.env.EXPRESSVPN_API_URL || API_URL,
  proxyUrl = process.env.EXPRESSVPN_SOCKS_URL || undefined,
) {
  const key = process.env.EXPRESSVPN_CONTROL_KEY;
  if (key === undefined) {
    if (apiUrl === API_URL && !proxyUrl) throw Error('Incomplete ExpressVPN container configuration');
    return { apiUrl, proxyUrl };
  }
  const internal = apiUrl === API_URL && proxyUrl === PROXY_URL;
  const local = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(apiUrl);
  const socks = /^socks5:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(proxyUrl ?? '');
  const paired = local && socks && Number(local[1]) !== Number(socks[1])
    && [Number(local[1]), Number(socks[1])].every(port => port >= 1024 && port <= 65535);
  if (!/^[a-f0-9]{64}$/.test(key) || (!internal && !paired)) {
    throw Error('Invalid ExpressVPN container configuration');
  }
  return { apiUrl, proxyUrl, key };
}

export type ExpressVpnConnection = ReturnType<typeof expressVpnConnection>;

/** Negotiate SOCKS5 locally without asking the proxy to open a remote connection. */
export async function checkExpressProxy(connection: ExpressVpnConnection, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!connection.key || !connection.proxyUrl) return;
  const endpoint = new URL(connection.proxyUrl);
  const socket = createConnection({ host: endpoint.hostname, port: Number(endpoint.port), signal });
  try {
    socket.write(Buffer.from([5, 1, 0]));
    let reply = Buffer.alloc(0);
    for await (const chunk of socket) {
      reply = Buffer.concat([reply, chunk]);
      if (reply.length >= 2) break;
    }
    if (reply.length !== 2 || reply[0] !== 5 || reply[1] !== 0) throw Error('ExpressVPN proxy unavailable');
  } finally {
    socket.destroy();
  }
}
