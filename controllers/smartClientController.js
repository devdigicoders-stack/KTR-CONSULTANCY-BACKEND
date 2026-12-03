const fs = require('fs');
const path = require('path');
const SmartClientFolder = require('../models/SmartClientFolder');
const { classifyDocumentWithAI } = require('../utils/aiDocClassifier');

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

// @desc    Get all Smart Client Folders
// @route   GET /api/smart-clients
// @access  Private (Staff/Admin)
exports.getSmartClientFolders = async (req, res) => {
  try {
    const folders = await SmartClientFolder.find().sort({ updatedAt: -1 });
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

    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    const extractedTexts = parseExtractedTexts(req.body.extractedTexts);
    const uploaderName = req.user?.name || 'Staff';

    const existingTitles = new Set();
    const docs = [];

    for (let i = 0; i < uploadedFiles.length; i++) {
      const file = uploadedFiles[i];
      const extractedText = extractedTexts[i] || '';
      const aiResult = await classifyDocumentWithAI({
        clientName: clientName.trim(),
        originalName: file.originalname,
        extractedText,
        filePath: file.path,
        mimeType: file.mimetype
      });

      const finalTitle = ensureUniqueAiTitle(aiResult.aiTitle, existingTitles);
      const isPdf = file.originalname.toLowerCase().endsWith('.pdf') || file.mimetype === 'application/pdf';
      const isImg = /\.(jpg|jpeg|png|webp)$/i.test(file.originalname) || file.mimetype?.startsWith('image/');

      docs.push({
        originalName: file.originalname,
        aiTitle: finalTitle,
        detectedCategory: aiResult.detectedCategory,
        detectedSubInfo: aiResult.detectedSubInfo,
        confidence: aiResult.confidence,
        fileUrl: `/uploads/${file.filename}`,
        fileType: isPdf ? 'pdf' : isImg ? 'image' : 'other',
        fileSize: file.size || 0,
        uploadedBy: req.user?._id || req.adminId,
        uploadedByName: uploaderName,
        uploadedAt: new Date()
      });
    }

    const folder = await SmartClientFolder.create({
      clientName: clientName.trim(),
      mobile: (mobile || '').trim(),
      dob: (dob || '').trim(),
      caseType: (caseType || '').trim(),
      caseAmount: Number(caseAmount) || 0,
      documents: docs,
      createdBy: req.user?._id || req.adminId,
      createdByName: uploaderName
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

    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    if (uploadedFiles.length === 0) {
      return res.status(400).json({ success: false, message: 'Please select at least one file to upload.' });
    }

    const extractedTexts = parseExtractedTexts(req.body.extractedTexts);
    const uploaderName = req.user?.name || 'Staff';

    const existingTitles = new Set(
      (folder.documents || []).map(d => (d.aiTitle || '').toLowerCase())
    );

    const addedDocs = [];
    for (let i = 0; i < uploadedFiles.length; i++) {
      const file = uploadedFiles[i];
      const extractedText = extractedTexts[i] || '';
      const aiResult = await classifyDocumentWithAI({
        clientName: folder.clientName,
        originalName: file.originalname,
        extractedText,
        filePath: file.path,
        mimeType: file.mimetype
      });

      const finalTitle = ensureUniqueAiTitle(aiResult.aiTitle, existingTitles);
      const isPdf = file.originalname.toLowerCase().endsWith('.pdf') || file.mimetype === 'application/pdf';
      const isImg = /\.(jpg|jpeg|png|webp)$/i.test(file.originalname) || file.mimetype?.startsWith('image/');

      const docEntry = {
        originalName: file.originalname,
        aiTitle: finalTitle,
        detectedCategory: aiResult.detectedCategory,
        detectedSubInfo: aiResult.detectedSubInfo,
        confidence: aiResult.confidence,
        fileUrl: `/uploads/${file.filename}`,
        fileType: isPdf ? 'pdf' : isImg ? 'image' : 'other',
        fileSize: file.size || 0,
        uploadedBy: req.user?._id || req.adminId,
        uploadedByName: uploaderName,
        uploadedAt: new Date()
      };

      folder.documents.push(docEntry);
      addedDocs.push(docEntry);
    }

    await folder.save();

    res.json({
      success: true,
      message: `${addedDocs.length} document(s) analyzed and renamed by AI!`,
      data: folder
    });
  } catch (error) {
    console.error('Upload Smart Client Docs Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Update AI title or notes of a document inside a Smart Client Folder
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
      doc.aiTitle = req.body.aiTitle.trim();
    }
    if (typeof req.body.notes === 'string') {
      doc.notes = req.body.notes.trim();
    }

    await folder.save();
    res.json({ success: true, message: 'Document updated', data: folder });
  } catch (error) {
    console.error('Update Smart Client Doc Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Delete a document inside a Smart Client Folder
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

    folder.documents.pull(req.params.docId);
    await folder.save();
    res.json({ success: true, message: 'Document removed', data: folder });
  } catch (error) {
    console.error('Delete Smart Client Doc Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};

// @desc    Delete an entire Smart Client Folder
// @route   DELETE /api/smart-clients/:id
// @access  Private (Staff/Admin)
exports.deleteSmartClientFolder = async (req, res) => {
  try {
    const folder = await SmartClientFolder.findByIdAndDelete(req.params.id);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'Client folder not found' });
    }
    res.json({ success: true, message: 'Client folder deleted' });
  } catch (error) {
    console.error('Delete Smart Client Folder Error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
};
