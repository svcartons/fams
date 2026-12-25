// A database that answers late, as the live one does: it is on another continent from the server.
import net from 'node:net';

/** Passes everything on to the database. `delay` is ms each way; `trips` counts messages sent to it. */
export async function farAway(url) {
  const to = new URL(url);
  const { hostname, port } = to;
  const link = { delay: 0, trips: 0 };
  const late = (a, b) => a.on('data', (d) => setTimeout(() => b.writable && b.write(d), link.delay));
  const listener = net.createServer((client) => {
    const server = net.connect(Number(port), hostname);
    client.on('data', () => { link.trips += 1; });
    late(client, server);
    late(server, client);
    for (const s of [client, server]) s.on('error', () => {}).on('close', () => { client.destroy(); server.destroy(); });
  });
  await new Promise((r) => listener.listen(0, '127.0.0.1', r));
  to.hostname = '127.0.0.1';
  to.port = String(listener.address().port);
  return Object.assign(link, { url: to.toString(), close: () => listener.close() });
}
