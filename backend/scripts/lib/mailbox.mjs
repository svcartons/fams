// A mail server for tests: keeps what it is sent and delivers nothing. Point SMTP_HOST and SMTP_PORT at it.
import net from 'node:net';

const decode = (raw) => {
  const [head, ...rest] = raw.split('\r\n\r\n');
  let body = rest.join('\r\n\r\n');
  if (/quoted-printable/i.test(head)) body = Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  if (/transfer-encoding: base64/i.test(head)) body = Buffer.from(body, 'base64').toString('utf8');
  return { subject: /^Subject: (.*)$/m.exec(head)?.[1].trim(), text: body };
};

export async function mailbox() {
  const mails = [];
  const server = net.createServer((socket) => {
    let to = '';
    let data = null;
    let pending = '';
    socket.on('error', () => {});
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      pending += chunk.toString('latin1');
      for (let end; (end = data === null ? pending.indexOf('\r\n') : pending.indexOf('\r\n.\r\n')) >= 0;) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + (data === null ? 2 : 5));
        if (data !== null) { mails.push({ to, ...decode(line) }); data = null; socket.write('250 ok\r\n'); continue; }
        if (/^RCPT TO:<(.*?)>/i.test(line)) to = /<(.*?)>/.exec(line)[1];
        if (/^DATA/i.test(line)) { data = ''; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    mails,
    /** The next mail to an address, or null when none comes. */
    async next(to, ms = 3000) {
      for (let waited = 0; waited < ms; waited += 25) {
        const i = mails.findIndex((m) => m.to === to);
        if (i >= 0) return mails.splice(i, 1)[0];
        await new Promise((r) => setTimeout(r, 25));
      }
      return null;
    },
    close: () => server.close(),
  };
}
