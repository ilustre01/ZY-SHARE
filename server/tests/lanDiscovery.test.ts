import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { startLanDiscovery, LAN_DISCOVERY_SERVICE } from '../src/network/lanDiscovery.ts';

test('LAN discovery responds only with the HTTP port and matching request nonce', async () => {
  const discovery = await startLanDiscovery({
    httpPort: 3217,
    discoveryPort: 0,
    bindHost: '127.0.0.1',
  });
  assert.ok(discovery, 'UDP discovery service should start');

  const client = dgram.createSocket('udp4');
  const nonce = 'zyshare-test-nonce-123456';

  try {
    const response = await new Promise<{ payload: Record<string, unknown>; port: number }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for discovery response')), 2000);
      client.once('message', (message, remote) => {
        clearTimeout(timeout);
        try {
          resolve({
            payload: JSON.parse(message.toString('utf8')) as Record<string, unknown>,
            port: remote.port,
          });
        } catch (error) {
          reject(error);
        }
      });
      client.bind(0, '127.0.0.1', () => {
        const request = Buffer.from(JSON.stringify({ service: LAN_DISCOVERY_SERVICE, nonce }), 'utf8');
        client.send(request, discovery.port, '127.0.0.1', (error) => {
          if (error) {
            clearTimeout(timeout);
            reject(error);
          }
        });
      });
    });

    assert.equal(response.port, discovery.port);
    assert.equal(response.payload.service, LAN_DISCOVERY_SERVICE);
    assert.equal(response.payload.nonce, nonce);
    assert.equal(response.payload.httpPort, 3217);
    assert.deepEqual(Object.keys(response.payload).sort(), ['httpPort', 'nonce', 'service']);
  } finally {
    client.close();
    await discovery.close();
  }
});

test('LAN discovery ignores malformed and unrelated UDP messages', async () => {
  const discovery = await startLanDiscovery({
    httpPort: 3218,
    discoveryPort: 0,
    bindHost: '127.0.0.1',
  });
  assert.ok(discovery);

  const client = dgram.createSocket('udp4');
  try {
    const response = await new Promise<boolean>((resolve, reject) => {
      const timeout = setTimeout(() => resolve(false), 350);
      client.on('message', () => {
        clearTimeout(timeout);
        resolve(true);
      });
      client.bind(0, '127.0.0.1', () => {
        client.send(Buffer.from('not-json'), discovery.port, '127.0.0.1');
        client.send(Buffer.from(JSON.stringify({ service: 'OTHER_SERVICE', nonce: 'zyshare-test-nonce' })), discovery.port, '127.0.0.1');
      });
      client.on('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
    });
    assert.equal(response, false);
  } finally {
    client.close();
    await discovery.close();
  }
});
