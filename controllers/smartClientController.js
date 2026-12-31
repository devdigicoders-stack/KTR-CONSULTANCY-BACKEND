const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const SmartClientFolder = require('../models/SmartClientFolder');
const ShareLink = require('../models/ShareLink');
const {
  classifyDocumentWithAI,
  learnFromStaffRename,
  runSmartAiAssistant,
  runCaseIntelligenceAnalysis
} = require('../utils/aiDocClassifier');
const { mergeAadhaarFilesToPdf } = require('../utils/aadhaarMerger');

const UPLOADS_DIR = path.join(__dirname, '../uploads');

// Helper: parse extractedTexts JSON array sent by frontend for PDFs
const parseExtractedTexts = (raw) => {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// Helper: ensure unique aiTitle inside a folder if duplicate category occurs (e.g. "Harshit Bank Statement (2)")
const ensureUniqueAiTitle = (baseTitle, existingTitles) => {
  const clean = (baseTitle || 'Document').trim();
  if (!existingTitles.has(clean.toLowerCase())) {
    existingTitles.add(clean.toLowerCase());
    return clean;
  }
  let counter = 2;
  while (existingTitles.has(`${clean} (${counter})`.toLowerCase())) {
    counter++;
  }
  const unique = `${clean} (${counter})`;
  existingTitles.add(unique.toLowerCase());
  return unique;
};

const isAadhaarDoc = (doc) => {
  if (!doc) return false;
  const cat = (doc.detectedCategory || '').toLowerCase();
  const title = (doc.aiTitle || '').toLowerCase();
  const orig = (doc.originalName || '').toLowerCase();
  return cat.includes('aadhaar') || cat.includes('aadhar') || title.includes('aadhaar') || title.includes('aadhar') || orig.includes('aadhaar') || orig.includes('aadhar');
};

const buildDocEntry = ({ file, originalFile, meta, aiResult, finalTitle, extractedText, userId, uploaderName, subFolderId = null }) => {
  const isPdf = file.originalname.toLowerCase().endsWith('.pdf') || file.mimetype === 'application/pdf';
  const isImg = /\.(jpg|jpeg|png|webp|jfif|gif|bmp)$/i.test(file.originalname) || file.mimetype?.startsWith('image/');
  const isReadable = meta?.isReadable === false || aiResult?.isReadable === false ? false : true;
  const readabilityWarning = !isReadable
    ? (aiResult?.readabilityWarning || meta?.readabilityWarning || 'Document uploaded, but it is not clearly readable. Please upload a clearer image.')
    : '';
  return {
    originalName: meta?.originalName || originalFile?.originalname || file.originalname,
    aiTitle: finalTitle,
    detectedCategory: aiResult.detectedCategory,
    detectedSubInfo: aiResult.detectedSubInfo,
    confidence: aiResult.confidence,
    fileUrl: `/uploads/${file.filename}`,
    originalFileUrl: originalFile ? `/uploads/${originalFile.filename}` : '',
    fileType: isPdf ? 'pdf' : isImg ? 'image' : 'other',
    fileSize: file.size || 0,
    isReadable,
    readabilityWarning,
    aiEnhanced: !!meta?.aiEnhanced,
    subFolderId: subFolderId || null,
    extractedTextSnippet: (extractedText || '').slice(0, 500),
    uploadedBy: userId,
    uploadedByName: uploaderName,
    uploadedAt: new Date()
  };
};

/**
 * Merges 2+ Aadhaar docs in a folder/subfolder into 1 PDF (grouped per subFolderId).
 */
const consolidateAadhaarDocsInFolder = async (folderDocs, clientName, userId, uploaderName) => {
  const groups = new Map();
  folderDocs.forEach((d, idx) => {
    if (!isAadhaarDoc(d)) return;
    const key = d.subFolderId ? String(d.subFolderId) : 'root';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(idx);
  });

  let updatedDocs = [...folderDocs];
  const dropSet = new Set();

  for (const [, aadhaarIndices] of groups.entries()) {
    if (aadhaarIndices.length < 2) continue;
    const aadhaarItems = aadhaarIndices.map(idx => updatedDocs[idx]);
    const merged = await mergeAadhaarFilesToPdf(aadhaarItems, UPLOADS_DIR, 'smart-aadhaar');
    if (!merged) continue;

    const firstName = (clientName || 'Client').trim().split(/\s+/)[0] || 'Client';
    const firstIdx = aadhaarIndices[0];
    const targetSubFolderId = updatedDocs[firstIdx]?.subFolderId || null;

    updatedDocs[firstIdx] = {
      originalName: 'Aadhaar Front + Back (Merged)',
      aiTitle: `${firstName} Aadhaar`,
      detectedCategory: 'Aadhaar Card',
      detectedSubInfo: `Merged ${aadhaarItems.length}-Part Aadhaar PDF`,
      confidence: 'high',
      fileUrl: merged.fileUrl,
      fileType: 'pdf',
      fileSize: merged.fileSize,
      subFolderId: targetSubFolderId,
      extractedTextSnippet: aadhaarItems.map(a => a.extractedTextSnippet || '').join(' ').slice(0, 500),
      uploadedBy: userId,
      uploadedByName: uploaderName,
      uploadedAt: new Date()
    };

    aadhaarIndices.slice(1).forEach(idx => dropSet.add(idx));
  }

  return updatedDocs.filter((_, idx) => !dropSet.has(idx));
};

// @desc    Get all active Smart Client Folders
// @route   GET /api/smart-clients
// @access  Private (Staff/Admin)
exports.getSmartClientFolders = async (req, res) => {
  try {
    const folders = await SmartClientFolder.find({ isDeleted: { $ne: true } }).sort({ updatedAt: -1 });
    res.json({ success: true, data: folders });
  } catch (error) {
    console.error('Get Smart Client Folders Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Get single Smart Client Folder by ID
// @route   GET /api/smart-clients/:id
// @access  Private (Staff/Admin)
exports.getSmartClientFolderById = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    res.json({ success: true, data: folder });
  } catch (error) {
    console.error('Get Smart Client Folder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Create Smart Client Folder & optionally upload + AI-rename initial files
// @route   POST /api/smart-clients
// @access  Private (Staff/Admin)
exports.createSmartClientFolder = async (req, res) => {
  try {
    const { clientName, mobile, dob, caseType, caseAmount } = req.body;
    if (!clientName || !clientName.trim()) {
      return res.status(400).json({ success: false, message: 'Client Name is required.' });
    }

    const uploadedFiles = Array.isArray(req.files)
      ? req.files
      : Array.isArray(req.files?.files)
      ? req.files.files
      : [];
    const originalFiles = Array.isArray(req.files?.originalFiles) ? req.files.originalFiles : [];
    const extractedTexts = parseExtractedTexts(req.body.extractedTexts);
    const imageMetas = parseExtractedTexts(req.body.imageMetas);
    const uploaderName = req.user?.name || 'Staff';
    const userId = req.user?._id || req.adminId;

    const existingTitles = new Set();
    // Classify in parallel (batches of 4) so multi-file uploads finish in ~1-3s instead of timing out
    const classifyResults = new Array(uploadedFiles.length);
    for (let start = 0; start < uploadedFiles.length; start += 4) {
      const slice = uploadedFiles.slice(start, start + 4);
      const batchOut = await Promise.all(
        slice.map((file, offset) => {
          const idx = start + offset;
          const meta = imageMetas[idx] || {};
          const origFile = typeof meta.originalFileIndex === 'number' ? originalFiles[meta.originalFileIndex] : null;
          const extractedText = extractedTexts[idx] || '';
          return classifyDocumentWithAI({
            clientName: clientName.trim(),
            originalName: meta.originalName || origFile?.originalname || file.originalname,
            extractedText,
            filePath: file.path,
            mimeType: file.mimetype
          }).catch(() => ({
            aiTitle: `${clientName.trim().split(/\s+/)[0] || 'Client'} ${(file.originalname || 'Document').replace(/\.[^/.]+$/, '')}`,
            detectedCategory: 'Other Document',
            detectedSubInfo: 'Fallback',
            confidence: 'low'
          }));
        })
      );
      batchOut.forEach((resItem, offset) => {
        classifyResults[start + offset] = resItem;
      });
    }

    let docs = [];
    for (let i = 0; i < uploadedFiles.length; i++) {
      const file = uploadedFiles[i];
      const meta = imageMetas[i] || {};
      const origFile = typeof meta.originalFileIndex === 'number' ? originalFiles[meta.originalFileIndex] : null;
      const extractedText = extractedTexts[i] || '';
      const aiResult = classifyResults[i];
      const finalTitle = ensureUniqueAiTitle(aiResult.aiTitle, existingTitles);
      docs.push(buildDocEntry({ file, originalFile: origFile, meta, aiResult, finalTitle, extractedText, userId, uploaderName }));
    }

    // Auto-merge 2+ Aadhaar parts into 1 single PDF
    docs = await consolidateAadhaarDocsInFolder(docs, clientName.trim(), userId, uploaderName);

    const folder = await SmartClientFolder.create({
      clientName: clientName.trim(),
      mobile: (mobile || '').trim(),
      dob: (dob || '').trim(),
      caseType: (caseType || '').trim(),
      caseAmount: Number(caseAmount) || 0,
      documents: docs,
      createdBy: userId,
      createdByName: uploaderName
    });

    // Run AI Case Intelligence in background so folder creation never times out
    setImmediate(async () => {
      try {
        const historicalFolders = await SmartClientFolder.find({ isDeleted: { $ne: true }, _id: { $ne: folder._id } })
          .sort({ updatedAt: -1 })
          .limit(30)
          .lean();
        const analysis = await runCaseIntelligenceAnalysis({
          folder: folder.toObject(),
          historicalFolders,
          uploadsDir: UPLOADS_DIR
        });
        await SmartClientFolder.findByIdAndUpdate(folder._id, { aiAnalysis: analysis });
      } catch (intelErr) {
        console.warn('Auto Case Intelligence on create skipped:', intelErr.message);
      }
    });

    res.status(201).json({
      success: true,
      message: docs.length > 0
        ? `Client folder created and ${docs.length} document(s) AI-organized!`
        : 'Client folder created successfully!',
      data: folder
    });
  } catch (error) {
    console.error('Create Smart Client Folder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Upload & AI-rename multiple documents into an existing Smart Client Folder
// @route   POST /api/smart-clients/:id/upload
// @access  Private (Staff/Admin)
exports.uploadToSmartClientFolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }

    const uploadedFiles = Array.isArray(req.files)
      ? req.files
      : Array.isArray(req.files?.files)
      ? req.files.files
      : [];
    if (uploadedFiles.length === 0) {
      return res.status(400).json({ success: false, message: 'Please select at least one file to upload.' });
    }

    const originalFiles = Array.isArray(req.files?.originalFiles) ? req.files.originalFiles : [];
    const extractedTexts = parseExtractedTexts(req.body.extractedTexts);
    const imageMetas = parseExtractedTexts(req.body.imageMetas);
    const targetSubFolderId = req.body.subFolderId && String(req.body.subFolderId).trim() ? String(req.body.subFolderId).trim() : null;
    const uploaderName = req.user?.name || 'Staff';
    const userId = req.user?._id || req.adminId;

    const existingTitles = new Set(
      (folder.documents || []).map(d => (d.aiTitle || '').toLowerCase())
    );

    const classifyResults = new Array(uploadedFiles.length);
    for (let start = 0; start < uploadedFiles.length; start += 4) {
      const slice = uploadedFiles.slice(start, start + 4);
      const batchOut = await Promise.all(
        slice.map((file, offset) => {
          const idx = start + offset;
          const meta = imageMetas[idx] || {};
          const origFile = typeof meta.originalFileIndex === 'number' ? originalFiles[meta.originalFileIndex] : null;
          const extractedText = extractedTexts[idx] || '';
          return classifyDocumentWithAI({
            clientName: folder.clientName,
            originalName: meta.originalName || origFile?.originalname || file.originalname,
            extractedText,
            filePath: file.path,
            mimeType: file.mimetype
          }).catch(() => ({
            aiTitle: `${(folder.clientName || 'Client').trim().split(/\s+/)[0] || 'Client'} ${(file.originalname || 'Document').replace(/\.[^/.]+$/, '')}`,
            detectedCategory: 'Other Document',
            detectedSubInfo: 'Fallback',
            confidence: 'low'
          }));
        })
      );
      batchOut.forEach((resItem, offset) => {
        classifyResults[start + offset] = resItem;
      });
    }

    const newDocs = [];
    for (let i = 0; i < uploadedFiles.length; i++) {
      const file = uploadedFiles[i];
      const meta = imageMetas[i] || {};
      const origFile = typeof meta.originalFileIndex === 'number' ? originalFiles[meta.originalFileIndex] : null;
      const extractedText = extractedTexts[i] || '';
      const aiResult = classifyResults[i];

      const finalTitle = ensureUniqueAiTitle(aiResult.aiTitle, existingTitles);
      newDocs.push(buildDocEntry({
        file,
        originalFile: origFile,
        meta,
        aiResult,
        finalTitle,
        extractedText,
        userId,
        uploaderName,
        subFolderId: targetSubFolderId
      }));
    }

    const combined = [...(folder.documents || []).map(d => d.toObject ? d.toObject() : d), ...newDocs];
    folder.documents = await consolidateAadhaarDocsInFolder(combined, folder.clientName, userId, uploaderName);
    await folder.save();

    // Run AI Case Intelligence in background so uploads stay fast
    setImmediate(async () => {
      try {
        const historicalFolders = await SmartClientFolder.find({ isDeleted: { $ne: true }, _id: { $ne: folder._id } })
          .sort({ updatedAt: -1 })
          .limit(30)
          .lean();
        const analysis = await runCaseIntelligenceAnalysis({
          folder: folder.toObject(),
          historicalFolders,
          uploadsDir: UPLOADS_DIR
        });
        await SmartClientFolder.findByIdAndUpdate(folder._id, { aiAnalysis: analysis });
      } catch (intelErr) {
        console.warn('Auto Case Intelligence on upload skipped:', intelErr.message);
      }
    });

    res.json({
      success: true,
      message: `${newDocs.length} document(s) analyzed and renamed by AI!`,
      data: folder
    });
  } catch (error) {
    console.error('Upload Smart Client Docs Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Update AI title or notes of a document inside a Smart Client Folder (and teach AI!)
// @route   PUT /api/smart-clients/:id/documents/:docId
// @access  Private (Staff/Admin)
exports.updateSmartClientDocument = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }

    const doc = folder.documents.id(req.params.docId);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    if (typeof req.body.aiTitle === 'string' && req.body.aiTitle.trim()) {
      const newTitle = req.body.aiTitle.trim();
      doc.aiTitle = newTitle;
      if (/aadhaa?r/i.test(newTitle)) {
        doc.detectedCategory = 'Aadhaar Card';
      }
      doc.detectedSubInfo = 'Renamed by Staff (AI Learned)';
      // Teach AI from staff correction
      await learnFromStaffRename({
        clientName: folder.clientName,
        originalName: doc.originalName,
        extractedText: doc.extractedTextSnippet,
        correctedTitle: newTitle,
        updatedByName: req.user?.name || 'Staff'
      });
    }
    if (typeof req.body.notes === 'string') {
      doc.notes = req.body.notes.trim();
    }

    // If folder now has 2+ Aadhaar docs after rename, auto-merge them into 1 PDF
    const currentDocs = (folder.documents || []).map(d => (d.toObject ? d.toObject() : d));
    folder.documents = await consolidateAadhaarDocsInFolder(
      currentDocs,
      folder.clientName,
      req.user?._id || req.adminId,
      req.user?.name || 'Staff'
    );

    await folder.save();
    res.json({ success: true, message: 'Document updated & AI trained for future uploads!', data: folder });
  } catch (error) {
    console.error('Update Smart Client Doc Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Soft-delete a document inside a Smart Client Folder (Admin backup preserved)
// @route   DELETE /api/smart-clients/:id/documents/:docId
// @access  Private (Staff/Admin)
exports.deleteSmartClientDocument = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }

    const doc = folder.documents.id(req.params.docId);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    if (!folder.deletedDocuments) folder.deletedDocuments = [];
    folder.deletedDocuments.push({
      originalName: doc.originalName,
      aiTitle: doc.aiTitle,
      detectedCategory: doc.detectedCategory,
      fileUrl: doc.fileUrl,
      originalFileUrl: doc.originalFileUrl || '',
      fileType: doc.fileType,
      fileSize: doc.fileSize,
      deletedAt: new Date(),
      deletedBy: req.user?._id || req.adminId,
      deletedByName: req.user?.name || 'Staff'
    });

    folder.documents.pull(req.params.docId);
    await folder.save();
    res.json({ success: true, message: 'Document removed', data: folder });
  } catch (error) {
    console.error('Delete Smart Client Doc Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Soft-delete an entire Smart Client Folder (Admin backup preserved)
// @route   DELETE /api/smart-clients/:id
// @access  Private (Staff/Admin)
exports.deleteSmartClientFolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    folder.isDeleted = true;
    folder.deletedAt = new Date();
    folder.deletedBy = req.user?._id || req.adminId;
    folder.deletedByName = req.user?.name || 'Staff';
    await folder.save();
    res.json({ success: true, message: 'Client folder moved to Admin backup' });
  } catch (error) {
    console.error('Delete Smart Client Folder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Get Admin-Only Backup of deleted Smart Client Folders & Documents
// @route   GET /api/smart-clients/admin/backups
// @access  Private (Admin ONLY)
exports.getSmartClientAdminBackups = async (req, res) => {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required for backups' });
    }
    const folders = await SmartClientFolder.find({
      $or: [{ isDeleted: true }, { 'deletedDocuments.0': { $exists: true } }]
    }).sort({ deletedAt: -1, updatedAt: -1 });
    res.json({ success: true, data: folders });
  } catch (error) {
    console.error('Get Smart Client Backups Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Restore a soft-deleted Smart Client Folder or Document (Admin ONLY)
// @route   POST /api/smart-clients/admin/backups/:id/restore
// @access  Private (Admin ONLY)
exports.restoreSmartClientBackup = async (req, res) => {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required to restore backups' });
    }
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Backup folder not found' });
    }

    const { docId } = req.body || {};
    if (docId) {
      const delDoc = (folder.deletedDocuments || []).find(d => d._id?.toString() === docId.toString());
      if (!delDoc) {
        return res.status(404).json({ success: false, message: 'Deleted document not found in backup' });
      }
      folder.documents.push({
        originalName: delDoc.originalName || 'Document',
        aiTitle: delDoc.aiTitle || delDoc.originalName || 'Restored Document',
        detectedCategory: delDoc.detectedCategory || 'Document',
        detectedSubInfo: 'Restored by Admin',
        fileUrl: delDoc.fileUrl,
        originalFileUrl: delDoc.originalFileUrl || '',
        fileType: delDoc.fileType || 'pdf',
        fileSize: delDoc.fileSize || 0,
        uploadedByName: delDoc.deletedByName || 'Restored'
      });
      folder.deletedDocuments = folder.deletedDocuments.filter(d => d._id?.toString() !== docId.toString());
      await folder.save();
      return res.json({ success: true, message: 'Document restored successfully!', data: folder });
    }

    folder.isDeleted = false;
    folder.deletedAt = null;
    await folder.save();
    res.json({ success: true, message: 'Client folder restored successfully!', data: folder });
  } catch (error) {
    console.error('Restore Smart Client Backup Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Create a short share link for Smart Client Folder / selected docs
// @route   POST /api/smart-clients/:id/share-link
// @access  Private (Staff/Admin)
exports.createSmartClientShareLink = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }

    const { documents = [] } = req.body;
    const docList = Array.isArray(documents) ? documents.filter(Boolean) : [];
    const code = crypto.randomBytes(3).toString('hex');

    const shareLink = await ShareLink.create({
      code,
      linkType: 'smartClient',
      smartClientId: folder._id,
      title: `${folder.clientName} - Documents`,
      documents: docList,
      createdByName: req.user?.name || 'Staff'
    });

    res.status(201).json({
      success: true,
      code: shareLink.code,
      data: shareLink
    });
  } catch (error) {
    console.error('Create Smart Client ShareLink Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    AI Document Assistant: Q&A (Bank balance, Salary, EMI, ITR) + Merge commands
// @route   POST /api/smart-clients/:id/ai-assistant
// @access  Private (Staff/Admin)
exports.aiAssistant = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }

    const { prompt, selectedDocIds = [] } = req.body;
    if (!prompt || !prompt.trim()) {
      return res.status(400).json({ success: false, message: 'Please enter a question or command.' });
    }

    const aiOut = await runSmartAiAssistant({
      folder,
      prompt: prompt.trim(),
      selectedDocIds: Array.isArray(selectedDocIds) ? selectedDocIds : [],
      uploadsDir: UPLOADS_DIR
    });

    let actionExecuted = null;
    if (aiOut?.action?.type === 'merge' && Array.isArray(aiOut.action.docIds) && aiOut.action.docIds.length >= 2) {
      const targetDocs = aiOut.action.docIds
        .map(id => folder.documents.id(id))
        .filter(Boolean);

      if (targetDocs.length >= 2) {
        const merged = await mergeAadhaarFilesToPdf(targetDocs, UPLOADS_DIR, 'smart-ai-merged');
        if (merged) {
          const firstName = (folder.clientName || 'Client').trim().split(/\s+/)[0] || 'Client';
          const newTitle = (aiOut.action.newTitle || `${firstName} Merged Document`).trim();
          folder.documents.push({
            originalName: targetDocs.map(d => d.aiTitle).join(' + '),
            aiTitle: newTitle,
            detectedCategory: 'Merged PDF',
            detectedSubInfo: `AI Merged (${targetDocs.length} files)`,
            confidence: 'high',
            fileUrl: merged.fileUrl,
            fileType: 'pdf',
            fileSize: merged.fileSize,
            uploadedBy: req.user?._id || req.adminId,
            uploadedByName: req.user?.name || 'Staff',
            uploadedAt: new Date()
          });
          await folder.save();
          actionExecuted = 'merge';
        }
      }
    }

    res.json({
      success: true,
      reply: aiOut.reply,
      actionExecuted,
      data: folder
    });
  } catch (error) {
    console.error('Smart Client AI Assistant Error:', error);
    res.status(500).json({ success: false, message: error.message || 'AI Assistant failed' });
  }
};

// @desc    Create a subfolder inside a Smart Client Folder (e.g. Firm Name, FY 25-26, Home Loan)
// @route   POST /api/smart-clients/:id/subfolders
// @access  Private (Staff/Admin)
exports.createSubfolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const { name, parentSubFolderId = null } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Folder name is required.' });
    }

    folder.subfolders = folder.subfolders || [];
    folder.subfolders.push({
      name: name.trim(),
      parentSubFolderId: parentSubFolderId || null,
      createdBy: req.user?._id || req.adminId,
      createdByName: req.user?.name || 'Staff',
      createdAt: new Date()
    });
    await folder.save();
    res.status(201).json({ success: true, message: 'Folder created!', data: folder });
  } catch (error) {
    console.error('Create Subfolder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Rename a subfolder inside a Smart Client Folder
// @route   PUT /api/smart-clients/:id/subfolders/:subId
// @access  Private (Staff/Admin)
exports.renameSubfolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const sub = folder.subfolders?.id(req.params.subId);
    if (!sub) {
      return res.status(404).json({ success: false, message: 'Subfolder not found' });
    }
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Folder name is required.' });
    }
    sub.name = name.trim();
    await folder.save();
    res.json({ success: true, message: 'Folder renamed!', data: folder });
  } catch (error) {
    console.error('Rename Subfolder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Soft-delete a subfolder (and move its docs to Admin backup)
// @route   DELETE /api/smart-clients/:id/subfolders/:subId
// @access  Private (Staff/Admin)
exports.deleteSubfolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const sub = folder.subfolders?.id(req.params.subId);
    if (!sub) {
      return res.status(404).json({ success: false, message: 'Subfolder not found' });
    }

    // Collect this subfolder + any nested child subfolders
    const toDeleteIds = new Set([String(sub._id)]);
    let added = true;
    while (added) {
      added = false;
      for (const s of folder.subfolders || []) {
        if (s.parentSubFolderId && toDeleteIds.has(String(s.parentSubFolderId)) && !toDeleteIds.has(String(s._id))) {
          toDeleteIds.add(String(s._id));
          added = true;
        }
      }
    }

    const userId = req.user?._id || req.adminId;
    const deleterName = req.user?.name || 'Staff';

    for (const s of folder.subfolders || []) {
      if (toDeleteIds.has(String(s._id))) {
        s.isDeleted = true;
        s.deletedAt = new Date();
        s.deletedBy = userId;
        s.deletedByName = deleterName;
      }
    }

    folder.deletedDocuments = folder.deletedDocuments || [];
    const remainingDocs = [];
    for (const d of folder.documents || []) {
      if (d.subFolderId && toDeleteIds.has(String(d.subFolderId))) {
        folder.deletedDocuments.push({
          originalName: d.originalName,
          aiTitle: d.aiTitle,
          detectedCategory: d.detectedCategory,
          fileUrl: d.fileUrl,
          originalFileUrl: d.originalFileUrl || '',
          fileType: d.fileType,
          fileSize: d.fileSize,
          deletedAt: new Date(),
          deletedBy: userId,
          deletedByName: deleterName
        });
      } else {
        remainingDocs.push(d);
      }
    }
    folder.documents = remainingDocs;

    await folder.save();
    res.json({ success: true, message: 'Folder deleted (backup preserved for Admin).', data: folder });
  } catch (error) {
    console.error('Delete Subfolder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Copy a document to root or a subfolder inside the same Smart Client Folder (keeps original)
// @route   POST /api/smart-clients/:id/documents/:docId/move
// @access  Private (Staff/Admin)
exports.moveDocumentToSubfolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const doc = folder.documents.id(req.params.docId);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }
    const targetSubId = req.body.subFolderId ? String(req.body.subFolderId) : null;
    const alreadyExists = (folder.documents || []).some(
      d => String(d.subFolderId || '') === String(targetSubId || '') && d.fileUrl === doc.fileUrl
    );
    if (!alreadyExists) {
      const obj = doc.toObject();
      delete obj._id;
      obj.subFolderId = targetSubId;
      folder.documents.push(obj);
      await folder.save();
    }
    res.json({ success: true, message: 'Document copied to folder!', data: folder });
  } catch (error) {
    console.error('Copy Document Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Copy multiple selected documents to root or a subfolder (keeps originals in existing folder)
// @route   POST /api/smart-clients/:id/documents/copy-to-folder
// @access  Private (Staff/Admin)
exports.copyDocumentsToSubfolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const { docIds = [], subFolderId = null } = req.body;
    if (!Array.isArray(docIds) || docIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Please select at least one document.' });
    }
    const targetSubId = subFolderId ? String(subFolderId) : null;
    let copiedCount = 0;

    for (const dId of docIds) {
      const doc = folder.documents.id(dId);
      if (!doc) continue;
      const alreadyExists = (folder.documents || []).some(
        d => String(d.subFolderId || '') === String(targetSubId || '') && d.fileUrl === doc.fileUrl
      );
      if (alreadyExists) continue;
      const obj = doc.toObject();
      delete obj._id;
      obj.subFolderId = targetSubId;
      folder.documents.push(obj);
      copiedCount++;
    }

    await folder.save();
    res.json({
      success: true,
      message: copiedCount > 0 ? `${copiedCount} document(s) copied to folder!` : 'Selected document(s) already exist in target folder.',
      data: folder
    });
  } catch (error) {
    console.error('Bulk Copy Documents Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Reorder documents inside a Smart Client Folder (or subfolder)
// @route   PUT /api/smart-clients/:id/documents/reorder
// @access  Private (Staff/Admin)
exports.reorderSmartClientDocuments = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const { orderedDocIds = [] } = req.body;
    if (!Array.isArray(orderedDocIds) || orderedDocIds.length === 0) {
      return res.status(400).json({ success: false, message: 'orderedDocIds array is required.' });
    }

    const orderSet = new Set(orderedDocIds.map(String));
    const byId = new Map((folder.documents || []).map(d => [String(d._id), d]));
    const reorderedSubset = orderedDocIds.map(id => byId.get(String(id))).filter(Boolean);

    // Replace positions of the reordered subset in-place while preserving docs from other subfolders
    let subIdx = 0;
    folder.documents = (folder.documents || []).map(d => {
      if (orderSet.has(String(d._id)) && subIdx < reorderedSubset.length) {
        return reorderedSubset[subIdx++];
      }
      return d;
    });

    await folder.save();
    res.json({ success: true, message: 'Document order updated!', data: folder });
  } catch (error) {
    console.error('Reorder Documents Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Merge selected documents (in exact selection serial order) into 1 PDF appended at the end; originals remain untouched
// @route   POST /api/smart-clients/:id/documents/merge-pdf
// @access  Private (Staff/Admin)
exports.mergeSmartClientDocumentsToPdf = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const { docIds = [], title = '', subFolderId = null } = req.body;
    if (!Array.isArray(docIds) || docIds.length < 2) {
      return res.status(400).json({ success: false, message: 'Please select at least 2 documents to merge.' });
    }

    const targetDocs = docIds
      .map(id => folder.documents.id(id))
      .filter(Boolean);

    if (targetDocs.length < 2) {
      return res.status(400).json({ success: false, message: 'Could not find at least 2 valid documents to merge.' });
    }

    const merged = await mergeAadhaarFilesToPdf(targetDocs, UPLOADS_DIR, 'smart-merged');
    if (!merged) {
      return res.status(500).json({ success: false, message: 'Failed to merge selected documents into PDF.' });
    }

    const firstName = (folder.clientName || 'Client').trim().split(/\s+/)[0] || 'Client';
    const finalTitle = (title || '').trim() || `${firstName} Merged Document`;

    folder.documents.push({
      originalName: targetDocs.map(d => d.aiTitle || d.originalName).join(' + '),
      aiTitle: finalTitle,
      detectedCategory: 'Merged PDF',
      detectedSubInfo: `Merged (${targetDocs.length} files)`,
      confidence: 'high',
      fileUrl: merged.fileUrl,
      fileType: 'pdf',
      fileSize: merged.fileSize,
      subFolderId: subFolderId || null,
      uploadedBy: req.user?._id || req.adminId,
      uploadedByName: req.user?.name || 'Staff',
      uploadedAt: new Date()
    });

    await folder.save();
    res.json({
      success: true,
      message: `Merged ${targetDocs.length} files into "${finalTitle}"!`,
      data: folder
    });
  } catch (error) {
    console.error('Merge Smart Client Docs Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Run / refresh AI Case Intelligence analysis using documents, staff updates & historical KTR cases
// @route   POST /api/smart-clients/:id/case-intelligence/analyze
// @access  Private (Staff/Admin)
exports.analyzeSmartClientCase = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const historicalFolders = await SmartClientFolder.find({
      isDeleted: { $ne: true },
      _id: { $ne: folder._id }
    })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();

    folder.aiAnalysis = await runCaseIntelligenceAnalysis({
      folder: folder.toObject(),
      historicalFolders,
      uploadsDir: UPLOADS_DIR
    });
    await folder.save();

    res.json({ success: true, message: 'AI Case Intelligence updated!', data: folder });
  } catch (error) {
    console.error('Analyze Case Intelligence Error:', error);
    res.status(500).json({ success: false, message: 'Failed to analyze case: ' + error.message });
  }
};

// @desc    Add staff update (banker query, pending doc, response, correction, observation, sanction, rejection, disbursement)
// @route   POST /api/smart-clients/:id/case-intelligence/updates
// @access  Private (Staff/Admin)
exports.addCaseIntelligenceUpdate = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const {
      updateType = 'observation',
      title = '',
      details = '',
      bankName = '',
      status = 'open',
      sanctionAmount = 0,
      disbursementAmount = 0
    } = req.body;

    if (!details || !details.trim()) {
      return res.status(400).json({ success: false, message: 'Update details are required.' });
    }

    folder.caseUpdates = folder.caseUpdates || [];
    folder.caseUpdates.push({
      updateType,
      title: title.trim(),
      details: details.trim(),
      bankName: bankName.trim(),
      status,
      sanctionAmount: Number(sanctionAmount) || 0,
      disbursementAmount: Number(disbursementAmount) || 0,
      updatedBy: req.user?._id || req.adminId,
      updatedByName: req.user?.name || 'Staff',
      createdAt: new Date()
    });

    // Auto-sync caseOutcome if sanction / rejection / disbursement logged
    folder.caseOutcome = folder.caseOutcome || {};
    if (updateType === 'sanction') {
      folder.caseOutcome.status = 'Sanctioned';
      if (Number(sanctionAmount) > 0) folder.caseOutcome.sanctionAmount = Number(sanctionAmount);
      if (bankName.trim()) folder.caseOutcome.bankName = bankName.trim();
    } else if (updateType === 'disbursement') {
      folder.caseOutcome.status = 'Disbursed';
      if (Number(disbursementAmount) > 0) folder.caseOutcome.disbursementAmount = Number(disbursementAmount);
      if (bankName.trim()) folder.caseOutcome.bankName = bankName.trim();
    } else if (updateType === 'rejection') {
      folder.caseOutcome.status = 'Rejected';
      folder.caseOutcome.rejectionReason = details.trim();
      if (bankName.trim()) folder.caseOutcome.bankName = bankName.trim();
    }
    folder.caseOutcome.updatedByName = req.user?.name || 'Staff';
    folder.caseOutcome.updatedAt = new Date();

    await folder.save();
    res.status(201).json({ success: true, message: 'Case update added!', data: folder });
  } catch (error) {
    console.error('Add Case Update Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Update final case outcome & (Admin-only) verifiedForLearning toggle
// @route   PUT /api/smart-clients/:id/case-intelligence/outcome
// @access  Private (Staff/Admin)
exports.updateCaseOutcome = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findById(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    const {
      status,
      sanctionAmount,
      disbursementAmount,
      bankName,
      rejectionReason,
      finalResolution,
      verifiedForLearning
    } = req.body;

    folder.caseOutcome = folder.caseOutcome || {};
    if (status) folder.caseOutcome.status = status;
    if (sanctionAmount !== undefined) folder.caseOutcome.sanctionAmount = Number(sanctionAmount) || 0;
    if (disbursementAmount !== undefined) folder.caseOutcome.disbursementAmount = Number(disbursementAmount) || 0;
    if (bankName !== undefined) folder.caseOutcome.bankName = String(bankName).trim();
    if (rejectionReason !== undefined) folder.caseOutcome.rejectionReason = String(rejectionReason).trim();
    if (finalResolution !== undefined) folder.caseOutcome.finalResolution = String(finalResolution).trim();
    if (typeof verifiedForLearning === 'boolean' && req.user?.role === 'admin') {
      folder.caseOutcome.verifiedForLearning = verifiedForLearning;
    }
    folder.caseOutcome.updatedByName = req.user?.name || 'Staff';
    folder.caseOutcome.updatedAt = new Date();

    await folder.save();
    res.json({ success: true, message: 'Case outcome updated!', data: folder });
  } catch (error) {
    console.error('Update Case Outcome Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Admin-Only: View & manage AI historical learning knowledge base
// @route   GET /api/smart-clients/admin/ai-knowledge
// @access  Private (Admin Only)
exports.getAiKnowledgeStats = async (req, res) => {
  try {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }
    const folders = await SmartClientFolder.find({ isDeleted: { $ne: true } })
      .select('clientName caseType caseAmount caseOutcome caseUpdates documents updatedAt')
      .sort({ updatedAt: -1 })
      .lean();
    res.json({ success: true, data: folders });
  } catch (error) {
    console.error('AI Knowledge Stats Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
