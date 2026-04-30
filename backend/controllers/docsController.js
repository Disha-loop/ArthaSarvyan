'use strict';
const db     = require('../config/db');
const multer = require('multer');
const path   = require('path');
const fs     = require('fs');
const { ensureTables, computeBufHash, signDocument, verifySignature } = require('../services/digitalSignatureService');

const storage = multer.diskStorage({
  destination: (req, file, cb) => { const d = path.join(__dirname, '../public/uploads/docs'); fs.mkdirSync(d, { recursive: true }); cb(null, d); },
  filename:    (req, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '_')}`),
});
exports.upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 }, fileFilter: (req, file, cb) => cb(null, ['.pdf','.jpg','.jpeg','.png','.docx','.txt'].includes(path.extname(file.originalname).toLowerCase())) });

exports.uploadDoc = async (req, res) => {
  try {
    await ensureTables();
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
    const filePath = '/uploads/docs/' + req.file.filename;
    const fileHash = computeBufHash(fs.readFileSync(req.file.path));
    const [result] = await db.query(
      'INSERT INTO documents (user_id, doc_name, doc_type, file_path, file_hash, file_size, mime_type) VALUES (?,?,?,?,?,?,?)',
      [req.user.id, req.file.originalname, req.body.doc_type || 'general', filePath, fileHash, req.file.size, req.file.mimetype]
    );
    await db.query("INSERT INTO signature_logs (document_id, user_id, action, ip_address, result) VALUES (?,?,'uploaded',?,'success')",
      [result.insertId, req.user.id, req.headers['x-forwarded-for'] || req.socket.remoteAddress]);
    res.status(201).json({ document_id: result.insertId, doc_name: req.file.originalname, file_hash: fileHash, file_size: req.file.size, is_signed: false, message: 'Uploaded. Use POST /api/docs/:id/sign to sign it.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getDocs = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT d.*, ds.signed_at, ds.algorithm FROM documents d LEFT JOIN digital_signatures ds ON ds.document_id=d.id WHERE d.user_id=? ORDER BY d.created_at DESC', [req.user.id]);
    res.json({ documents: rows, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.signDoc = async (req, res) => {
  try {
    await ensureTables();
    const result = await signDocument(parseInt(req.params.id), req.user.id, req.headers['x-forwarded-for'] || req.socket.remoteAddress);
    res.json({ ...result, message: '✅ Document signed with RSA-SHA256.', note: 'In production: Aadhaar eSign or registered DSC.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.verifyDoc = async (req, res) => {
  try {
    await ensureTables();
    const result = await verifySignature(parseInt(req.params.id), req.user.id, req.headers['x-forwarded-for'] || req.socket.remoteAddress);
    res.json({ ...result, verdict: result.is_valid ? '✅ Signature VALID. Document not tampered.' : result.tampered ? '🚨 Document TAMPERED. Hash mismatch.' : '❌ Signature INVALID.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getDocLogs = async (req, res) => {
  try {
    await ensureTables();
    const docId = parseInt(req.params.id);
    const [doc] = await db.query('SELECT id FROM documents WHERE id=? AND user_id=?', [docId, req.user.id]);
    if (!doc.length) return res.status(404).json({ error: 'Document not found.' });
    const [logs] = await db.query('SELECT action, ip_address, result, note, created_at FROM signature_logs WHERE document_id=? ORDER BY created_at ASC', [docId]);
    res.json({ document_id: docId, audit_trail: logs });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
