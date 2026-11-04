const crypto = require('crypto');

const ALGORITHM = 'aes-256-cbc';
const ENCRYPTION_KEY = process.env.DOC_SECRET_KEY || process.env.JWT_SECRET || 'ktr_secure_doc_encryption_key_2026_32bytes';
const KEY = crypto.createHash('sha256').update(String(ENCRYPTION_KEY)).digest();
const IV_LENGTH = 16;

/**
 * Encrypt a document password before storing in MongoDB
 */
exports.encryptPassword = (text) => {
  if (!text || typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
    let encrypted = cipher.update(trimmed, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return iv.toString('hex') + ':' + encrypted;
  } catch (err) {
    console.error('Encryption error:', err);
    return trimmed;
  }
};

/**
 * Decrypt a stored document password for authorized PDF viewing/unlocking
 */
exports.decryptPassword = (text) => {
  if (!text || typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (!trimmed || !trimmed.includes(':')) return trimmed; // Plaintext fallback
  try {
    const parts = trimmed.split(':');
    if (parts.length !== 2 || parts[0].length !== 32) return trimmed;
    const iv = Buffer.from(parts[0], 'hex');
    const encryptedText = parts[1];
    const decipher = crypto.createDecipheriv(ALGORITHM, KEY, iv);
    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    return trimmed;
  }
};

/**
 * Automatically extract password from note text if staff or client wrote it in remarks/notes
 * e.g. "Pswd vive0502", "password: 123456", "pwd - secret@123", "password is 987654"
 */
exports.extractPasswordFromText = (text) => {
  if (!text || typeof text !== 'string') return '';
  // 1. Keyword followed by delimiter (: = -)
  let m = text.match(/\b(?:password|pswd|pwd|pass)\s*[:=\-]\s*([^\s,;]+)/i);
  if (m && m[1]) return m[1].trim();

  // 2. Keyword followed by 'is'
  m = text.match(/\b(?:password|pswd|pwd)\s+is\s+([^\s,;]+)/i);
  if (m && m[1]) return m[1].trim();

  // 3. Short abbreviation followed directly by password word
  m = text.match(/\b(?:pswd|pwd)\s+([a-zA-Z0-9@#$%_*\.+-]+)/i);
  if (m && m[1]) return m[1].trim();

  return '';
};

