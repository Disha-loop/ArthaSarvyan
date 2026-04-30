'use strict';
/**
 * FINLIFE — Digital Signature Service (PKI / RSA-SHA256)
 * In production: replace with Aadhaar eSign or registered DSC.
 */

const crypto = require('crypto');
const db     = require('../config/db');
const fs     = require('fs');
const path   = require('path');

let _ready = false;
const ensureTables = async () => {
  if (_ready) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      user_id    INT NOT NULL,
      doc_name   VARCHAR(255) NOT NULL,
      doc_type   VARCHAR(100) DEFAULT 'general',
      file_path  VARCHAR(500) NOT NULL,
      file_hash  VARCHAR(64)  NOT NULL,
      file_size  INT DEFAULT NULL,
      mime_type  VARCHAR(100) DEFAULT NULL,
      is_signed  TINYINT(1)   NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_doc_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  await db.query(`
    CREATE TABLE IF NOT EXISTS digital_signatures (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      document_id    INT NOT NULL,
      user_id        INT NOT NULL,
      signature_hex  TEXT NOT NULL,
      public_key_pem TEXT NOT NULL,
      algorithm      VARCHAR(50) NOT NULL DEFAULT 'RSA-SHA256',
      signed_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      is_valid       TINYINT(1) NOT NULL DEFAULT 1,
      INDEX idx_ds_doc  (document_id),
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id)     REFERENCES users(id)     ON DELETE CASCADE
    )
  `).catch(() => {});
  await db.query(`
    CREATE TABLE IF NOT EXISTS signature_logs (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      document_id INT NOT NULL,
      user_id     INT NOT NULL,
      action      ENUM('uploaded','signed','verified','revoked') NOT NULL,
      ip_address  VARCHAR(45) DEFAULT NULL,
      result      ENUM('success','failed') NOT NULL DEFAULT 'success',
      note        TEXT DEFAULT NULL,
      created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sl_doc (document_id),
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  await db.query(`
    CREATE TABLE IF NOT EXISTS user_key_pairs (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      user_id          INT NOT NULL UNIQUE,
      public_key_pem   TEXT NOT NULL,
      private_key_enc  TEXT NOT NULL,
      created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _ready = true;
};

const getUserKeyPair = async (userId) => {
  const [rows] = await db.query('SELECT * FROM user_key_pairs WHERE user_id=?', [userId]);
  if (rows.length) return { publicKey: rows[0].public_key_pem, privateKey: rows[0].private_key_enc };
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding:  { type: 'spki',  format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  await db.query('INSERT INTO user_key_pairs (user_id, public_key_pem, private_key_enc) VALUES (?,?,?)',
    [userId, publicKey, privateKey]);
  return { publicKey, privateKey };
};

const computeHash    = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
const computeBufHash = (buffer)   => crypto.createHash('sha256').update(buffer).digest('hex');

const signDocument = async (documentId, userId, ipAddress = null) => {
  await ensureTables();
  const [docs] = await db.query('SELECT * FROM documents WHERE id=? AND user_id=?', [documentId, userId]);
  if (!docs.length) throw new Error('Document not found.');
  const { publicKey, privateKey } = await getUserKeyPair(userId);
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(docs[0].file_hash);
  sign.end();
  const signatureHex = sign.sign(privateKey, 'hex');
  const [result] = await db.query(
    "INSERT INTO digital_signatures (document_id, user_id, signature_hex, public_key_pem, algorithm) VALUES (?,?,?,?,'RSA-SHA256')",
    [documentId, userId, signatureHex, publicKey]
  );
  await db.query('UPDATE documents SET is_signed=1 WHERE id=?', [documentId]);
  await db.query("INSERT INTO signature_logs (document_id, user_id, action, ip_address, result) VALUES (?,?,'signed',?,'success')",
    [documentId, userId, ipAddress]);
  return { signature_id: result.insertId, document_id: documentId, file_hash: docs[0].file_hash, algorithm: 'RSA-SHA256', signed_at: new Date().toISOString(), public_key: publicKey };
};

const verifySignature = async (documentId, userId, ipAddress = null) => {
  await ensureTables();
  const [docs] = await db.query('SELECT * FROM documents WHERE id=?', [documentId]);
  if (!docs.length) throw new Error('Document not found.');
  const [sigs] = await db.query('SELECT * FROM digital_signatures WHERE document_id=? ORDER BY signed_at DESC LIMIT 1', [documentId]);
  if (!sigs.length) throw new Error('No signature found for this document.');
  const doc = docs[0];
  const sig = sigs[0];
  let currentHash;
  try { currentHash = computeHash(path.join(__dirname, '..', 'public', doc.file_path)); }
  catch (e) { throw new Error('Document file not found on server.'); }
  const hashMatch = currentHash === doc.file_hash;
  let sigValid = false;
  try {
    const verify = crypto.createVerify('RSA-SHA256');
    verify.update(doc.file_hash);
    verify.end();
    sigValid = verify.verify(sig.public_key_pem, sig.signature_hex, 'hex');
  } catch (e) { sigValid = false; }
  const isValid = hashMatch && sigValid;
  await db.query("INSERT INTO signature_logs (document_id, user_id, action, ip_address, result, note) VALUES (?,?,'verified',?,?,?)",
    [documentId, userId, ipAddress, isValid ? 'success' : 'failed',
     isValid ? null : `hash_match:${hashMatch} sig_valid:${sigValid}`]);
  return { document_id: documentId, doc_name: doc.doc_name, is_valid: isValid, hash_match: hashMatch, signature_valid: sigValid, signed_at: sig.signed_at, file_hash: doc.file_hash, current_hash: currentHash, tampered: !hashMatch };
};

module.exports = { ensureTables, getUserKeyPair, computeHash, computeBufHash, signDocument, verifySignature };
