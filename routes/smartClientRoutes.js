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
  createSmartClientShareLink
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

router.route('/')
  .get(protect, getSmartClientFolders)
  .post(protect, upload.array('files', 200), createSmartClientFolder);

router.route('/:id')
  .get(protect, getSmartClientFolderById)
  .delete(protect, deleteSmartClientFolder);

router.post('/:id/upload', protect, upload.array('files', 200), uploadToSmartClientFolder);
router.post('/:id/share-link', protect, createSmartClientShareLink);

router.route('/:id/documents/:docId')
  .put(protect, updateSmartClientDocument)
  .delete(protect, deleteSmartClientDocument);

module.exports = router;
