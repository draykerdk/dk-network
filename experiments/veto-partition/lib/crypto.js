'use strict';

// Canonical encoding, hashing and Ed25519 signatures, from node:crypto only.
// Keys are derived from a seed and a label so that a run is reproducible to the byte:
// Ed25519 signatures are deterministic, so the same seed gives the same entries,
// the same ids and the same output.

const crypto = require('node:crypto');

// JSON with object keys sorted at every depth: the bytes that are hashed and signed.
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

// PKCS#8 DER prefix of an Ed25519 private key; the 32-byte seed follows it.
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

function keyFromSeed(label, seed) {
  const raw = Buffer.from(sha256(`${seed}:${label}`), 'hex');
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, raw]), format: 'der', type: 'pkcs8' });
  const spki = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return { label, privateKey, pub: spki.subarray(spki.length - 32).toString('hex') };
}

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const publicKeys = new Map();

function publicKey(pubHex) {
  let key = publicKeys.get(pubHex);
  if (!key) {
    key = crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(pubHex, 'hex')]), format: 'der', type: 'spki' });
    publicKeys.set(pubHex, key);
  }
  return key;
}

function sign(key, message) {
  return crypto.sign(null, Buffer.from(message), key.privateKey).toString('hex');
}

function verify(pubHex, message, sigHex) {
  if (typeof pubHex !== 'string' || !/^[0-9a-f]{64}$/.test(pubHex)) return false;
  if (typeof sigHex !== 'string' || !/^[0-9a-f]{128}$/.test(sigHex)) return false;
  return crypto.verify(null, Buffer.from(message), publicKey(pubHex), Buffer.from(sigHex, 'hex'));
}

module.exports = { canonical, sha256, keyFromSeed, sign, verify };
