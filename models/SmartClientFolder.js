const mongoose = require('mongoose');

const smartDocumentSchema = new mongoose.Schema({
  originalName: {
    type: String,
    required: true
  },
  aiTitle: {
    type: String,
    required: true
  },
  detectedCategory: {
    type: String,
    default: 'Document'
  },
  detectedSubInfo: {
    type: String,
    default: ''
  },
  confidence: {
    type: String,
    enum: ['high', 'medium', 'low'],
    default: 'medium'
  },
  fileUrl: {
    type: String,
    required: true
  },
  fileType: {
    type: String,
    default: 'pdf'
  },
  fileSize: {
    type: Number,
    default: 0
  },
  notes: {
    type: String,
    default: ''
  },
  extractedTextSnippet: {
    type: String,
    default: ''
  },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin'
  },
  uploadedByName: {
    type: String,
    default: 'Staff'
  },
  uploadedAt: {
    type: Date,
    default: Date.now
  }
});

const smartClientFolderSchema = new mongoose.Schema(
  {
    clientName: {
      type: String,
      required: true,
      trim: true
    },
    mobile: {
      type: String,
      trim: true,
      default: ''
    },
    dob: {
      type: String,
      trim: true,
      default: ''
    },
    caseType: {
      type: String,
      trim: true,
      default: ''
    },
    caseAmount: {
      type: Number,
      default: 0
    },
    documents: [smartDocumentSchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin'
    },
    createdByName: {
      type: String,
      default: 'Staff'
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('SmartClientFolder', smartClientFolderSchema);
