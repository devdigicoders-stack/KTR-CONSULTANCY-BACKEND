const mongoose = require('mongoose');

const aiRenameMemorySchema = new mongoose.Schema(
  {
    originalNameLower: {
      type: String,
      trim: true,
      index: true,
      default: ''
    },
    keywords: [
      {
        type: String,
        trim: true
      }
    ],
    correctedCategory: {
      type: String,
      trim: true,
      default: 'Document'
    },
    titleTemplate: {
      type: String,
      required: true,
      trim: true
    },
    usageCount: {
      type: Number,
      default: 1
    },
    updatedByName: {
      type: String,
      default: 'Staff'
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('AiRenameMemory', aiRenameMemorySchema);
