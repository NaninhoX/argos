// O servidor local carrega o .env e, sem código de acesso, deixa as rotas abertas: não pode atender a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { escutar } from '../tools/dev-server.mjs';

test('dev-server: escuta só na própria máquina', async () => {
  const server = escutar(0);
  await once(server, 'listening');
  try {
    assert.equal(server.address().address, '127.0.0.1');
  } finally {
    server.close();
  }
});
