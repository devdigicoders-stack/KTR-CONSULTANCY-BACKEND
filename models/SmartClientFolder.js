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
  subFolderId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null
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
    caseUpdates: [
      {
        updateType: {
          type: String,
          enum: ['banker_query', 'pending_doc', 'response', 'correction', 'observation', 'sanction', 'rejection', 'disbursement'],
          default: 'observation'
        },
        title: { type: String, default: '' },
        details: { type: String, required: true },
        bankName: { type: String, default: '' },
        status: { type: String, enum: ['open', 'resolved', 'pending'], default: 'open' },
        sanctionAmount: { type: Number, default: 0 },
        disbursementAmount: { type: Number, default: 0 },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
        updatedByName: { type: String, default: 'Staff' },
        createdAt: { type: Date, default: Date.now }
      }
    ],
    caseOutcome: {
      status: {
        type: String,
        enum: ['In Progress', 'Sanctioned', 'Disbursed', 'Rejected', 'Closed'],
        default: 'In Progress'
      },
      sanctionAmount: { type: Number, default: 0 },
      disbursementAmount: { type: Number, default: 0 },
      bankName: { type: String, default: '' },
      rejectionReason: { type: String, default: '' },
      finalResolution: { type: String, default: '' },
      verifiedForLearning: { type: Boolean, default: true },
      updatedByName: { type: String, default: '' },
      updatedAt: { type: Date }
    },
    aiAnalysis: {
      pros: [String],
      cons: [String],
      missingDocs: [String],
      possibleBankerQueries: [String],
      suggestions: [String],
      factsVsAssumptions: { type: String, default: '' },
      confidenceNote: { type: String, default: '' },
      similarCases: [
        {
          folderId: { type: mongoose.Schema.Types.ObjectId, ref: 'SmartClientFolder' },
          clientName: String,
          caseType: String,
          caseAmount: Number,
          outcomeStatus: String,
          challenges: String,
          solutions: String,
          bankResponse: String
        }
      ],
      lastAnalyzedAt: { type: Date }
    },
    subfolders: [
      {
        name: { type: String, required: true, trim: true },
        parentSubFolderId: { type: mongoose.Schema.Types.ObjectId, default: null },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
        createdByName: { type: String, default: 'Staff' },
        createdAt: { type: Date, default: Date.now },
        isDeleted: { type: Boolean, default: false },
        deletedAt: { type: Date },
        deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
        deletedByName: { type: String, default: '' }
      }
    ],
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
