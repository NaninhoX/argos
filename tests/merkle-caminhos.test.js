// merkleProofs (árvore montada uma vez, O(n log n)) deve dar o mesmo resultado, byte a byte, que
// merkleRoot e merkleProof (referência, O(n²) quando chamada por folha).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { merkleProof, merkleProofs, merkleRoot, verifyProof } from '../lib/merkle.js';

const leaves = (n) => Array.from({ length: n }, (_, i) => createHash('sha256').update(`folha-${i}`).digest('hex'));

function confere(n) {
  const l = leaves(n);
  const novo = merkleProofs(l);
  assert.equal(novo.root, merkleRoot(l), `raiz, n=${n}`);
  assert.equal(novo.proofs.length, n);
  for (let i = 0; i < n; i++) assert.deepStrictEqual(novo.proofs[i], merkleProof(l, i), `caminho, n=${n}, i=${i}`);
}

test('merkleProofs: igual à referência para n de 1 a 70', () => {
  for (let n = 1; n <= 70; n++) confere(n);
});

test('merkleProofs: igual à referência para n maiores', () => {
  for (const n of [127, 128, 129, 257, 1000, 1025]) confere(n);
});

test('merkleProofs: cada caminho verifica contra a raiz', () => {
  const l = leaves(37);
  const { root, proofs } = merkleProofs(l);
  l.forEach((leaf, i) => assert.equal(verifyProof(leaf, proofs[i], root), true));
});

test('merkleProofs: sem folhas lança RangeError, como merkleRoot', () => {
  assert.throws(() => merkleProofs([]), RangeError);
  assert.throws(() => merkleRoot([]), RangeError);
});

test('merkleProofs: 4.000 folhas em menos de 3 s', () => {
  const l = leaves(4000);
  const t0 = process.hrtime.bigint();
  const { root, proofs } = merkleProofs(l);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(proofs.length, 4000);
  assert.equal(root, merkleRoot(l));
  assert.ok(ms < 3000, `levou ${ms.toFixed(0)} ms`);
});
