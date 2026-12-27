// A loading screen has no buttons. A file that neither arrives nor fails would keep
// a player on it for good.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { download } from '../../src/render/download';

let server: Server;
let base = '';
const hung = new Set<ServerResponse>();
let hungUp = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/whole') res.writeHead(200, { 'content-type': 'image/webp' }).end('all of it');
    else if (req.url === '/missing') res.writeHead(404).end();
    else if (req.url === '/half') { res.writeHead(200); res.write('half of'); hung.add(res); }
    else if (req.url === '/slowly') {
      // Steady, but a good deal slower than the patience it is given.
      res.writeHead(200);
      let left = 8;
      const drip = setInterval(() => {
        res.write('x');
        if (--left === 0) { clearInterval(drip); res.end(); }
      }, 200);
    } else {
      hung.add(res);
      res.on('close', () => { hungUp++; });
    }
  });
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  for (const res of hung) res.destroy();
  server.close();
});

describe('a download', () => {
  it('brings back the file, and what sort it is', async () => {
    const file = await download(`${base}/whole`);
    expect(await file.text()).toBe('all of it');
    expect(file.type).toBe('image/webp');
  });

  it('fails at once if there is no such file', async () => {
    await expect(download(`${base}/missing`)).rejects.toThrow('404');
  });

  it('is given up on when it never answers, and cancelled', async () => {
    const before = hungUp;
    await expect(download(`${base}/never`, 0.5)).rejects.toThrow('gave up waiting');
    await expect.poll(() => hungUp).toBe(before + 1);
  });

  it('is given up on when it stops half way', async () => {
    await expect(download(`${base}/half`, 0.5)).rejects.toThrow('gave up waiting');
  });

  it('is waited for as long as it keeps coming', async () => {
    expect((await download(`${base}/slowly`, 0.6)).size).toBe(8);
  });

  it('is waited for while anything else is still coming, since it may only be in the queue', async () => {
    const started = performance.now();
    const queued = download(`${base}/never`, 0.6).catch(() => performance.now() - started);
    await download(`${base}/slowly`, 5);
    expect(await queued).toBeGreaterThan(1800);
  });
});
