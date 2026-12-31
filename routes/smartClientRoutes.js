const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { protect } = require('../middleware/authMiddleware');
const {
  getSmartClientFolders,
  getSmartClientFolderById,
  createSmartClientFolder,
  uploadToSmartClientFolder,
  updateSmartClientDocument,
  deleteSmartClientDocument,
  deleteSmartClientFolder,
  createSmartClientShareLink,
  aiAssistant,
  getSmartClientAdminBackups,
  restoreSmartClientBackup,
  createSubfolder,
  renameSubfolder,
  deleteSubfolder,
  moveDocumentToSubfolder,
  copyDocumentsToSubfolder,
  reorderSmartClientDocuments,
  mergeSmartClientDocumentsToPdf,
  analyzeSmartClientCase,
  addCaseIntelligenceUpdate,
  updateCaseOutcome,
  getAiKnowledgeStats
} = require('../controllers/smartClientController');

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const dir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    const uId = req.adminId || req.user?._id || 'staff';
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `smart-${uId}-${uniqueSuffix}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 }
});

const uploadFields = upload.fields([
  { name: 'files', maxCount: 200 },
  { name: 'originalFiles', maxCount: 200 }
]);

// Admin-Only Backup & AI Knowledge Routes (must be before /:id)
router.get('/admin/backups', protect, getSmartClientAdminBackups);
router.post('/admin/backups/:id/restore', protect, restoreSmartClientBackup);
router.get('/admin/ai-knowledge', protect, getAiKnowledgeStats);

router.route('/')
  .get(protect, getSmartClientFolders)
  .post(protect, uploadFields, createSmartClientFolder);

router.route('/:id')
  .get(protect, getSmartClientFolderById)
  .delete(protect, deleteSmartClientFolder);

router.post('/:id/upload', protect, uploadFields, uploadToSmartClientFolder);
router.post('/:id/share-link', protect, createSmartClientShareLink);
router.post('/:id/subfolders', protect, createSubfolder);
router.put('/:id/subfolders/:subId', protect, renameSubfolder);
router.delete('/:id/subfolders/:subId', protect, deleteSubfolder);
router.post('/:id/documents/copy-to-folder', protect, copyDocumentsToSubfolder);
router.put('/:id/documents/reorder', protect, reorderSmartClientDocuments);
router.post('/:id/documents/merge-pdf', protect, mergeSmartClientDocumentsToPdf);
router.post('/:id/documents/:docId/move', protect, moveDocumentToSubfolder);
router.post('/:id/case-intelligence/analyze', protect, analyzeSmartClientCase);
router.post('/:id/case-intelligence/updates', protect, addCaseIntelligenceUpdate);
router.put('/:id/case-intelligence/outcome', protect, updateCaseOutcome);
router.post('/:id/ai-assistant', protect, aiAssistant);

router.route('/:id/documents/:docId')
  .put(protect, updateSmartClientDocument)
  .delete(protect, deleteSmartClientDocument);

module.exports = router;
