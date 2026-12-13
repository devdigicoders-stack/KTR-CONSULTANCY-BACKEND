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
  originalFileUrl: {
    type: String,
    default: ''
  },
  fileType: {
    type: String,
    default: 'pdf'
  },
  fileSize: {
    type: Number,
    default: 0
  },
  isReadable: {
    type: Boolean,
    default: true
  },
  readabilityWarning: {
    type: String,
    default: ''
  },
  aiEnhanced: {
    type: Boolean,
    default: false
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
    deletedDocuments: [
      {
        originalName: String,
        aiTitle: String,
        detectedCategory: String,
        fileUrl: String,
        originalFileUrl: String,
        fileType: String,
        fileSize: Number,
        deletedAt: { type: Date, default: Date.now },
        deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
        deletedByName: String
      }
    ],
    isDeleted: {
      type: Boolean,
      default: false,
      index: true
    },
    deletedAt: {
      type: Date
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin'
    },
    deletedByName: {
      type: String,
      default: ''
    },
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
