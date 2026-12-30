import { once } from 'node:events';
import { createServer } from 'node:net';

/** Accept only the SOCKS5 greeting. This fixture cannot route a connection. */
export async function socksFixture() {
  let accepts = true;
  const proxy = createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.once('data', data => {
      if (typeof data === 'string' || !data.equals(Buffer.from([5, 1, 0]))) return socket.destroy();
      socket.end(Buffer.from([5, accepts ? 0 : 255]));
    });
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const address = proxy.address();
  if (!address || typeof address === 'string') throw Error('Expected proxy port');
  return {
    url: 'socks5://127.0.0.1:' + address.port,
    setAvailable(value: boolean) { accepts = value; },
    close: () => new Promise<void>(resolve => proxy.close(() => resolve())),
  };
}
