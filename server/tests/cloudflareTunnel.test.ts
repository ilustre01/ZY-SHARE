import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CloudflareTunnelManager,
  normalizeTunnelHostname,
  validateTunnelToken,
} from '../src/remote/cloudflareTunnel.ts';

test('Cloudflare hostname validation accepts public DNS hostnames and rejects URLs/local names', () => {
  assert.equal(normalizeTunnelHostname('Media.Example.com'), 'media.example.com');
  assert.equal(normalizeTunnelHostname('media.example.com.'), 'media.example.com');
  assert.throws(() => normalizeTunnelHostname('https://media.example.com'), /solo el dominio/);
  assert.throws(() => normalizeTunnelHostname('localhost'), /dominio público/);
  assert.throws(() => normalizeTunnelHostname('media.local'), /dominio público/);
  assert.throws(() => normalizeTunnelHostname('not a domain'), /formato DNS/);
});

test('Cloudflare tunnel token validation rejects empty and unsafe values', () => {
  assert.equal(validateTunnelToken('A'.repeat(60)), 'A'.repeat(60));
  assert.throws(() => validateTunnelToken(''), /token.*válido/i);
  assert.throws(() => validateTunnelToken('A'.repeat(40) + ' '), /token.*válido/i);
});

test('Cloudflare manager stores its token outside SQLite and never returns the secret in status', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-cloudflare-test-'));
  const token = 'A'.repeat(64);
  try {
    const manager = new CloudflareTunnelManager({
      dataDir: tempDir,
      binaryPath: path.join(tempDir, 'missing-cloudflared.exe'),
      originPort: 8787,
    });
    const configured = await manager.configure('media.example.com', token);
    assert.equal(configured.configured, true);
    assert.equal(configured.enabled, true);
    assert.equal(configured.hostname, 'media.example.com');
    assert.equal(configured.publicUrl, 'https://media.example.com');
    assert.equal(configured.tokenSaved, true);
    assert.equal(JSON.stringify(configured).includes(token), false);

    const tokenFile = path.join(tempDir, 'remote-access', 'cloudflare-tunnel.token');
    const configFile = path.join(tempDir, 'remote-access', 'cloudflare-tunnel.json');
    assert.equal(fs.readFileSync(tokenFile, 'utf8').trim(), token);
    const savedConfig = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Record<string, unknown>;
    assert.equal(savedConfig.hostname, 'media.example.com');
    assert.equal(savedConfig.enabled, true);
    assert.equal(JSON.stringify(savedConfig).includes(token), false);

    const stopped = await manager.stop();
    assert.equal(stopped.enabled, false);
    assert.equal(stopped.configured, true);
    assert.equal(fs.existsSync(tokenFile), true);

    const cleared = await manager.clearConfiguration();
    assert.equal(cleared.configured, false);
    assert.equal(cleared.enabled, false);
    assert.equal(fs.existsSync(tokenFile), false);
    assert.equal(fs.existsSync(configFile), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
