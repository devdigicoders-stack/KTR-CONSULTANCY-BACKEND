const fs = require('fs');
const axios = require('axios');
const AiRenameMemory = require('../models/AiRenameMemory');

/**
 * Extracts first-name prefix from clientName (e.g. "Harshit Khare" -> "Harshit")
 */
const getFirstName = (fullName) => {
  const clean = (fullName || 'Client').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  return parts[0] || 'Client';
};

/**
 * Extracts Assessment Year / Financial Year like "AY 25-26", "AY 24-25", "FY 24-25"
 */
const extractYearTag = (text) => {
  if (!text) return '';
  // Look for "Assessment Year 2025-26" or "AY 2025-26" or "AY 25-26"
  let m = text.match(/(?:assessment\s*year|a\.?\s*y\.?)\s*[:\-]?\s*(20)?(\d{2})\s*[-–/]\s*(20)?(\d{2})/i);
  if (m) {
    return `AY ${m[2]}-${m[4]}`;
  }
  // Look for "Financial Year 2024-25" or "FY 2024-25"
  m = text.match(/(?:financial\s*year|f\.?\s*y\.?)\s*[:\-]?\s*(20)?(\d{2})\s*[-–/]\s*(20)?(\d{2})/i);
  if (m) {
    return `FY ${m[2]}-${m[4]}`;
  }
  // Fallback standalone year range like 2025-26 or 25-26
  m = text.match(/\b(20)?(2[0-9])\s*[-–]\s*(2[0-9])\b/);
  if (m) {
    return `AY ${m[2]}-${m[3]}`;
  }
  return '';
};

const detectBankName = (text) => {
  if (!text) return '';
  const banks = [
    { key: 'ICICI', re: /\bicici\s*bank\b|\bicici\b/i },
    { key: 'HDFC', re: /\bhdfc\s*bank\b|\bhdfc\b/i },
    { key: 'SBI', re: /\bstate\s*bank\s*of\s*india\b|\bsbi\b/i },
    { key: 'PNB', re: /\bpunjab\s*national\s*bank\b|\bpnb\b/i },
    { key: 'Axis', re: /\baxis\s*bank\b|\baxis\b/i },
    { key: 'Kotak', re: /\bkotak\s*mahindra\b|\bkotak\b/i },
    { key: 'BOB', re: /\bbank\s*of\s*baroda\b|\bbob\b/i },
    { key: 'Canara', re: /\bcanara\s*bank\b/i },
    { key: 'Union Bank', re: /\bunion\s*bank\b/i },
    { key: 'IndusInd', re: /\bindusind\b/i },
    { key: 'Yes Bank', re: /\byes\s*bank\b/i },
    { key: 'IDFC', re: /\bidfc\s*first\b|\bidfc\b/i },
    { key: 'Federal', re: /\bfederal\s*bank\b/i },
    { key: 'Bajaj', re: /\bbajaj\s*finserv\b|\bbajaj\s*housing\b/i },
    { key: 'LIC HFL', re: /\blic\s*housing\b|\blic\s*hfl\b/i }
  ];
  for (const b of banks) {
    if (b.re.test(text)) return b.key;
  }
  return '';
};

/**
 * Rule + pattern based smart document classifier (works 100% locally with PDF text + filename)
 */
const ruleBasedClassify = ({ clientName, originalName, extractedText }) => {
  const firstName = getFirstName(clientName);
  const text = `${extractedText || ''}`;
  const fileLower = (originalName || '').toLowerCase();
  const combined = `${text}\n${originalName || ''}`;
  const yearTag = extractYearTag(combined);
  const bankName = detectBankName(combined);

  // 1. PAN Card
  if (
    /income\s*tax\s*department|permanent\s*account\s*number/i.test(text) ||
    /\b[A-Z]{5}[0-9]{4}[A-Z]\b/.test(text) ||
    /\bpan\b|pan[_\s-]?card/i.test(fileLower)
  ) {
    return {
      aiTitle: `${firstName} PAN`,
      detectedCategory: 'PAN Card',
      detectedSubInfo: 'Smart Text AI',
      confidence: text ? 'high' : 'medium'
    };
  }

  // 2. Aadhaar Card
  if (
    /unique\s*identification\s*authority|uidai|mera\s*aadhaar|aadhaar|aadhar|\b\d{4}\s+\d{4}\s+\d{4}\b/i.test(text) ||
    /aadha?r/i.test(fileLower)
  ) {
    return {
      aiTitle: `${firstName} Aadhaar`,
      detectedCategory: 'Aadhaar Card',
      detectedSubInfo: 'Smart Text AI',
      confidence: text ? 'high' : 'medium'
    };
  }

  // 3. Computation of Income
  if (
    /computation\s*of\s*(?:total\s*)?income|statement\s*of\s*total\s*income|gross\s*total\s*income/i.test(text) ||
    /\bcomp(?:utation)?\b/i.test(fileLower)
  ) {
    const suffix = yearTag ? ` ${yearTag}` : '';
    return {
      aiTitle: `${firstName} Computation${suffix}`,
      detectedCategory: 'Computation',
      detectedSubInfo: yearTag || 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 4. Income Tax Return (ITR / ITR-V / Acknowledgement)
  if (
    /indian\s*income\s*tax\s*return|itr[\s-]*[1-7v]|acknowledgement\s*number|efiling|income\s*tax\s*return/i.test(text) ||
    /\bitr\b/i.test(fileLower)
  ) {
    const suffix = yearTag ? ` ${yearTag}` : '';
    return {
      aiTitle: `${firstName} ITR${suffix}`,
      detectedCategory: 'ITR',
      detectedSubInfo: yearTag || 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 5. Form 16
  if (/form\s*no\.?\s*16|certificate\s*under\s*section\s*203/i.test(text) || /form[\s_-]*16/i.test(fileLower)) {
    const suffix = yearTag ? ` ${yearTag}` : '';
    return {
      aiTitle: `${firstName} Form 16${suffix}`,
      detectedCategory: 'Form 16',
      detectedSubInfo: yearTag || 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 6. Sanction Letter
  if (/sanction\s*letter|loan\s*sanctioned|facility\s*sanctioned/i.test(text) || /sanction/i.test(fileLower)) {
    const prefix = bankName ? `${bankName} ` : '';
    return {
      aiTitle: `${firstName} ${prefix}Sanction Letter`,
      detectedCategory: 'Sanction Letter',
      detectedSubInfo: bankName || 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 7. Bank Statement
  if (
    /statement\s*of\s*account|account\s*statement|opening\s*balance|closing\s*balance|withdrawal|deposit|ifsc\s*code|micr\s*code/i.test(text) ||
    /bank[\s_-]*stmt|statement|passbook/i.test(fileLower)
  ) {
    const prefix = bankName ? `${bankName} ` : '';
    return {
      aiTitle: `${firstName} ${prefix}Bank Statement`,
      detectedCategory: 'Bank Statement',
      detectedSubInfo: bankName || 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 8. Salary Slip / Pay Slip
  if (/salary\s*slip|pay\s*slip|payslip|basic\s*pay|net\s*salary|gross\s*earnings/i.test(text) || /salary|payslip/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} Salary Slip`,
      detectedCategory: 'Salary Slip',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 9. Balance Sheet / P&L
  if (/balance\s*sheet|profit\s*(?:&|and)\s*loss|trading\s*account|capital\s*account/i.test(text) || /balance[\s_-]*sheet|p&l|pnl/i.test(fileLower)) {
    const suffix = yearTag ? ` ${yearTag}` : '';
    return {
      aiTitle: `${firstName} Balance Sheet${suffix}`,
      detectedCategory: 'Balance Sheet',
      detectedSubInfo: yearTag || 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 10. GST Certificate / Return
  if (/gstin|goods\s*and\s*services\s*tax|form\s*gst\s*reg|gstr/i.test(text) || /\bgst\b/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} GST Document`,
      detectedCategory: 'GST',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 11. Udyam / MSME
  if (/udyam\s*registration|ministry\s*of\s*micro,\s*small/i.test(text) || /udyam|msme/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} Udyam Registration`,
      detectedCategory: 'Udyam / MSME',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 12. Property Registry / Sale Deed / Chain Deed
  if (/sale\s*deed|conveyance\s*deed|sub[\s-]*registrar|stamp\s*duty|khasra|khatauni|registry/i.test(text) || /deed|registry|property|map|naksha/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} Property Document`,
      detectedCategory: 'Property Document',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 13. CIBIL Report
  if (/transunion\s*cibil|credit\s*score|cibil\s*score|experian|equifax/i.test(text) || /cibil/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} CIBIL Report`,
      detectedCategory: 'CIBIL Report',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'high'
    };
  }

  // 14. Electricity Bill / Rent Agreement
  if (/electricity\s*bill|uppcl|power\s*corporation/i.test(text) || /bill|light/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} Electricity Bill`,
      detectedCategory: 'Utility Bill',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'medium'
    };
  }
  if (/rent\s*agreement|lease\s*deed|tenancy/i.test(text) || /rent|lease/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} Rent Agreement`,
      detectedCategory: 'Rent Agreement',
      detectedSubInfo: 'Smart Text AI',
      confidence: 'medium'
    };
  }

  // 15. Photo / Selfie
  if (/photo|selfie|pic|img/i.test(fileLower)) {
    return {
      aiTitle: `${firstName} Photo`,
      detectedCategory: 'Photograph',
      detectedSubInfo: 'Filename AI',
      confidence: 'low'
    };
  }

  // Clean fallback using original filename without extension
  const cleanOrig = (originalName || 'Document')
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    aiTitle: `${firstName} ${cleanOrig || 'Document'}`,
    detectedCategory: 'Other Document',
    detectedSubInfo: 'Needs Review',
    confidence: 'low'
  };
};

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'page', 'date', 'name', 'number', 'pdf', 'jpg', 'jpeg', 'png', 'scan', 'img', 'doc', 'document', 'file', 'copy', 'photo', 'pic', 'whatsapp', 'image', 'screenshot', 'cam']);

const isGenericCameraFilename = (name) => {
  const lower = (name || '').toLowerCase().trim();
  if (!lower) return true;
  return /^(img|dsc|pxl|vid|screenshot|whatsapp\s*image|photo|image|scan|cam|doc|document|file)[\s_-]*\d*/i.test(lower) ||
    /\b(img|dsc|screenshot|whatsapp)\b/i.test(lower);
};

const extractKeywords = (originalName, extractedText) => {
  const raw = `${originalName || ''} ${extractedText || ''}`
    .toLowerCase()
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  const tokens = raw.split(/\s+/).filter(t => t.length >= 3 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));
  return Array.from(new Set(tokens)).slice(0, 18);
};

/**
 * Saves staff rename correction to AiRenameMemory so future uploads learn from it.
 */
exports.learnFromStaffRename = async ({ clientName, originalName, extractedText, correctedTitle, updatedByName }) => {
  try {
    const cleanTitle = (correctedTitle || '').trim();
    if (!cleanTitle) return;

    const firstName = getFirstName(clientName);
    let titleTemplate = cleanTitle;
    if (firstName && firstName.length >= 2) {
      const re = new RegExp(`\\b${firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (re.test(cleanTitle)) {
        titleTemplate = cleanTitle.replace(re, '{CLIENT}');
      } else {
        titleTemplate = `{CLIENT} ${cleanTitle}`;
      }
    }

    const origLower = (originalName || '').toLowerCase().trim();
    if (isGenericCameraFilename(origLower) && !(extractedText || '').trim()) {
      // Do not pollute AiRenameMemory with generic camera names (IMG_..., WhatsApp Image...)
      return;
    }
    const keywords = extractKeywords(originalName, extractedText);

    // Infer category from corrected title
    let correctedCategory = 'Document';
    if (/pan/i.test(cleanTitle)) correctedCategory = 'PAN Card';
    else if (/aadhaa?r/i.test(cleanTitle)) correctedCategory = 'Aadhaar Card';
    else if (/itr/i.test(cleanTitle)) correctedCategory = 'ITR';
    else if (/comp/i.test(cleanTitle)) correctedCategory = 'Computation';
    else if (/bank|statement|stmt/i.test(cleanTitle)) correctedCategory = 'Bank Statement';
    else if (/sanction/i.test(cleanTitle)) correctedCategory = 'Sanction Letter';
    else if (/salary|slip/i.test(cleanTitle)) correctedCategory = 'Salary Slip';
    else if (/form\s*16/i.test(cleanTitle)) correctedCategory = 'Form 16';
    else if (/gst/i.test(cleanTitle)) correctedCategory = 'GST';
    else if (/property|deed|registry|map/i.test(cleanTitle)) correctedCategory = 'Property Document';
    else if (/cibil/i.test(cleanTitle)) correctedCategory = 'CIBIL Report';
    else if (/photo|pic/i.test(cleanTitle)) correctedCategory = 'Photograph';

    const existing = origLower
      ? await AiRenameMemory.findOne({ originalNameLower: origLower })
      : null;

    if (existing) {
      existing.titleTemplate = titleTemplate;
      existing.correctedCategory = correctedCategory;
      existing.keywords = Array.from(new Set([...(existing.keywords || []), ...keywords])).slice(0, 25);
      existing.usageCount = (existing.usageCount || 1) + 1;
      existing.updatedByName = updatedByName || 'Staff';
      await existing.save();
    } else {
      await AiRenameMemory.create({
        originalNameLower: origLower,
        keywords,
        correctedCategory,
        titleTemplate,
        usageCount: 1,
        updatedByName: updatedByName || 'Staff'
      });
    }
  } catch (err) {
    console.warn('AI learnFromStaffRename error:', err.message);
  }
};

/**
 * Optional Gemini Vision / Multimodal AI classification when GEMINI_API_KEY is configured in .env.
 * Incorporates staff-learned AiRenameMemory and falls back gracefully to ruleBasedClassify.
 */
exports.classifyDocumentWithAI = async ({ clientName, originalName, extractedText, filePath, mimeType }) => {
  const firstName = getFirstName(clientName);
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const origLower = (originalName || '').toLowerCase().trim();
  const docKeywords = extractKeywords(originalName, extractedText);

  // 1. Check staff-learned AiRenameMemory (skip for images or generic camera filenames so Vision AI inspects the actual photo)
  const isImageInput = Boolean(mimeType && mimeType.startsWith('image/')) || /\.(jpe?g|png|webp|bmp|gif|avif|jfif)$/i.test(origLower);
  let learnedExamples = [];
  try {
    learnedExamples = await AiRenameMemory.find().sort({ usageCount: -1, updatedAt: -1 }).limit(15);
    if (!isImageInput && !isGenericCameraFilename(origLower)) {
      const exactMatch = learnedExamples.find(m => m.originalNameLower && m.originalNameLower === origLower);
      if (exactMatch) {
        return {
          aiTitle: exactMatch.titleTemplate.replace(/\{CLIENT\}/g, firstName),
          detectedCategory: exactMatch.correctedCategory || 'Document',
          detectedSubInfo: 'Learned from Staff',
          confidence: 'high'
        };
      }

      // Keyword overlap match (>= 3 matching meaningful keywords)
      let bestMem = null;
      let bestScore = 0;
      for (const mem of learnedExamples) {
        if (!mem.keywords || mem.keywords.length === 0) continue;
        const overlap = mem.keywords.filter(k => docKeywords.includes(k)).length;
        if (overlap >= 3 && overlap > bestScore) {
          bestScore = overlap;
          bestMem = mem;
        }
      }
      if (bestMem) {
        const yearTag = extractYearTag(`${extractedText || ''} ${originalName || ''}`);
        let title = bestMem.titleTemplate.replace(/\{CLIENT\}/g, firstName);
        if (yearTag && !/AY\s*\d{2}-\d{2}|FY\s*\d{2}-\d{2}/i.test(title) && /itr|comp|form\s*16|balance/i.test(title)) {
          title = `${title} ${yearTag}`;
        }
        return {
          aiTitle: title,
          detectedCategory: bestMem.correctedCategory || 'Document',
          detectedSubInfo: 'Learned from Staff',
          confidence: 'high'
        };
      }
    }
  } catch (memErr) {
    console.warn('AiRenameMemory lookup skipped:', memErr.message);
  }

  // 2. Gemini Multimodal Vision AI (with learned examples in prompt)
  if (apiKey && filePath && fs.existsSync(filePath)) {
    try {
      const stats = fs.statSync(filePath);
      if (stats.size <= 10 * 1024 * 1024) {
        const base64Data = fs.readFileSync(filePath).toString('base64');
        const resolvedMime = mimeType || (originalName?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
        const examplesBlock = learnedExamples.length > 0
          ? `\nStaff preferred naming examples:\n${learnedExamples.slice(0, 8).map(e => `- "${e.originalNameLower || e.correctedCategory}" -> "${e.titleTemplate.replace(/\{CLIENT\}/g, firstName)}"`).join('\n')}`
          : '';

        const prompt = `You are a financial/loan document classifier for an Indian loan consultancy.
Client Name: "${clientName}" (First Name: "${firstName}")
Original Filename: "${originalName}"${examplesBlock}
Analyze the attached document and identify:
1. Exact document type (use "Aadhaar Card" for Aadhaar front/back/full, "PAN Card" for PAN, "ITR", "Computation", "Bank Statement", "Salary Slip", "Form 16", "Property Document", "Sanction Letter", "GST", "Balance Sheet", "CIBIL Report", "Photograph", "Rent Agreement", "Utility Bill").
2. Assessment/Financial Year if applicable (format like "AY 25-26" or "FY 24-25").
3. Bank name if applicable (e.g. HDFC, ICICI, SBI, PNB).
4. Produce a short clean title starting with "${firstName}", e.g. "${firstName} PAN", "${firstName} Aadhaar", "${firstName} ITR AY 25-26", "${firstName} HDFC Bank Statement".
5. Check readability: Is the text/numbers/details on this document clearly readable? Set "isReadable": true or false (set false ONLY if heavily blurred, too dark, cut off, or unreadable).

Respond ONLY with valid JSON:
{"aiTitle": "...", "detectedCategory": "...", "detectedSubInfo": "...", "isReadable": true}`;

        const payload = {
          contents: [{
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: resolvedMime, data: base64Data } }
            ]
          }]
        };

        const isVertexExpressKey = apiKey.startsWith('AQ.');
        const endpoints = isVertexExpressKey
          ? [
              `https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`
            ]
          : [
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
              `https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent?key=${apiKey}`
            ];

        let resp = null;
        for (const url of endpoints) {
          try {
            resp = await axios.post(url, payload, { timeout: 25000 });
            if (resp?.data?.candidates?.[0]) break;
          } catch (endpointErr) {
            console.warn('Gemini endpoint attempt failed:', endpointErr.response?.status || endpointErr.message);
          }
        }

        const rawText = resp?.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed.aiTitle) {
            const readable = parsed.isReadable !== false;
            return {
              aiTitle: parsed.aiTitle.trim(),
              detectedCategory: (parsed.detectedCategory || 'Document').trim(),
              detectedSubInfo: (parsed.detectedSubInfo || 'Gemini Vision AI').trim(),
              confidence: 'high',
              isReadable: readable,
              readabilityWarning: readable ? '' : 'Document uploaded, but it is not clearly readable. Please upload a clearer image.'
            };
          }
        }
      }
    } catch (err) {
      console.warn('Gemini AI fallback to local classifier:', err.message);
    }
  }

  return ruleBasedClassify({ clientName, originalName, extractedText });
};

/**
 * Shared Gemini caller with model fallback (gemini-2.5-flash -> gemini-2.0-flash)
 * and automatic text-only retry if multimodal inlineData fails (e.g., encrypted PDF).
 */
const callGeminiWithFallback = async ({ apiKey, parts, textOnlyParts = null, timeoutMs = 45000 }) => {
  const isVertexExpressKey = apiKey.startsWith('AQ.');
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  const buildUrls = (model) =>
    isVertexExpressKey
      ? [
          `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${apiKey}`,
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`
        ]
      : [
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${apiKey}`
        ];

  let lastErrorMsg = '';
  const tryPayloads = textOnlyParts ? [parts, textOnlyParts] : [parts];

  for (const currentParts of tryPayloads) {
    const payload = { contents: [{ role: 'user', parts: currentParts }] };
    for (const model of models) {
      for (const url of buildUrls(model)) {
        try {
          const resp = await axios.post(url, payload, { timeout: timeoutMs });
          const text = resp?.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (text) return { text, usedTextOnly: currentParts === textOnlyParts };
        } catch (err) {
          const status = err.response?.status;
          const apiErr = err.response?.data?.error?.message || err.message;
          lastErrorMsg = status ? `HTTP ${status}: ${apiErr}` : apiErr;
          console.warn(`Gemini (${model}) attempt failed:`, lastErrorMsg);
          // On 401/403 invalid key, no need to keep retrying other models
          if (status === 401 || status === 403) break;
        }
      }
    }
  }

  return { text: '', error: lastErrorMsg || 'No response from Gemini AI' };
};

/**
 * Smart AI Document Assistant: answers financial/banking/salary/ITR questions across folder documents
 * and parses natural-language commands (like merging or renaming documents).
 */
exports.runSmartAiAssistant = async ({ folder, prompt, selectedDocIds = [], uploadsDir }) => {
  const path = require('path');
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const docs = folder?.documents || [];
  const cleanPrompt = (prompt || '').trim();

  // Helper: local regex fallback for "merge #1 and #2" or "merge 1, 2"
  const parseLocalMergeCommand = () => {
    if (!/\bmerge\b|\bcombine\b/i.test(cleanPrompt)) return null;
    const nums = [...cleanPrompt.matchAll(/#?(\d+)/g)].map(m => parseInt(m[1], 10)).filter(n => n >= 1 && n <= docs.length);
    const uniqueIndices = Array.from(new Set(nums));
    if (uniqueIndices.length >= 2) {
      return {
        type: 'merge',
        docIds: uniqueIndices.map(n => docs[n - 1]._id.toString()),
        newTitle: `${getFirstName(folder.clientName)} Merged Document`
      };
    }
    if (selectedDocIds.length >= 2) {
      return {
        type: 'merge',
        docIds: selectedDocIds,
        newTitle: `${getFirstName(folder.clientName)} Merged Document`
      };
    }
    return null;
  };

  if (!apiKey) {
    const localAction = parseLocalMergeCommand();
    if (localAction) {
      return {
        reply: `Merging ${localAction.docIds.length} selected documents into "${localAction.newTitle}"...`,
        action: localAction
      };
    }
    return {
      reply: 'Gemini API key is not configured on the server yet. Please add GEMINI_API_KEY to backend/.env to analyze bank statements, salary slips, and ITRs.',
      action: { type: 'none' }
    };
  }

  // Pick target documents to attach (up to 3 most relevant files, <= 8MB total)
  let targetDocs = selectedDocIds.length > 0
    ? docs.filter(d => selectedDocIds.includes(d._id.toString())).slice(0, 3)
    : [...docs];

  if (selectedDocIds.length === 0 && targetDocs.length > 3) {
    const q = cleanPrompt.toLowerCase();
    const scored = targetDocs.map(d => {
      let score = 0;
      const hay = `${d.aiTitle} ${d.detectedCategory} ${d.originalName} ${d.extractedTextSnippet || ''}`.toLowerCase();
      if (/bank|balance|emi|deduction|bounce|ecs|nach|statement/.test(q) && /bank|statement/.test(hay)) score += 10;
      if (/salary|gross|net|pay|slip|form\s*16/.test(q) && /salary|slip|form\s*16|bank/.test(hay)) score += 10;
      if (/itr|tax|computation|income|ay|fy|average/.test(q) && /itr|comp|balance|gst/.test(hay)) score += 10;
      if (/pan|aadhaar|kyc|dob/.test(q) && /pan|aadhaa?r/.test(hay)) score += 10;
      return { d, score };
    });
    scored.sort((a, b) => b.score - a.score);
    targetDocs = scored.slice(0, 3).map(s => s.d);
  }

  const docCatalog = docs.map((d, idx) => {
    const snip = d.extractedTextSnippet ? ` | TextSnippet: "${d.extractedTextSnippet.replace(/\s+/g, ' ').slice(0, 250)}"` : '';
    return `#${idx + 1} [ID: ${d._id}] Title: "${d.aiTitle}" | Category: ${d.detectedCategory} | FileType: ${d.fileType}${snip}`;
  }).join('\n');

  const updatesBlock = (folder.caseUpdates || []).length > 0
    ? `\nRecent Staff Updates & Queries:\n${folder.caseUpdates.slice(-6).map(u => `- [${u.updateType}] ${u.title || ''}: ${u.details}`).join('\n')}`
    : '';

  const systemText = `You are an expert Indian Loan Underwriting & Financial Document AI Assistant for KTR Consultants.
Client: ${folder.clientName} | Mobile: ${folder.mobile || 'N/A'} | DOB: ${folder.dob || 'N/A'} | Case Type: ${folder.caseType || 'N/A'} | Amount: ₹${folder.caseAmount || 0}${updatesBlock}

Documents in this client's folder:
${docCatalog || '(No documents)'}

User Request: "${cleanPrompt}"

Instructions:
1. Answer using evidence from the attached documents and text snippets. Distinguish verified facts from assumptions, and cite exact document titles (e.g. #1, #2).
2. If the user asks for averages, totals, salary, EMI, or ITR income, show clear calculations in INR (₹) and mention if any document/year/page is missing or unreadable.
3. If the user gives a command to MERGE documents (e.g. "merge #1 and #2", "combine ITR and Computation"), return action.type = "merge", action.docIds = [exact IDs], and action.newTitle starting with "${getFirstName(folder.clientName)}".
4. Otherwise set action.type = "none".

Respond ONLY with valid JSON:
{
  "reply": "Detailed, clear markdown-friendly answer here...",
  "action": {
    "type": "none" | "merge",
    "docIds": [],
    "newTitle": ""
  }
}`;

  const parts = [{ text: systemText }];
  const textOnlyParts = [{ text: systemText }];

  let totalBytes = 0;
  for (const d of targetDocs) {
    const filePath = path.join(uploadsDir, path.basename(d.fileUrl || ''));
    if (fs.existsSync(filePath)) {
      const st = fs.statSync(filePath);
      if (st.size <= 6 * 1024 * 1024 && totalBytes + st.size <= 8 * 1024 * 1024) {
        totalBytes += st.size;
        const mime = d.fileType === 'pdf' ? 'application/pdf' : 'image/jpeg';
        parts.push({ text: `\n--- Attached Document: "${d.aiTitle}" (ID: ${d._id}) ---` });
        parts.push({
          inlineData: {
            mimeType: mime,
            data: fs.readFileSync(filePath).toString('base64')
          }
        });
      }
    }
  }

  const aiResp = await callGeminiWithFallback({ apiKey, parts, textOnlyParts, timeoutMs: 55000 });
  const rawText = aiResp.text || '';

  if (!rawText) {
    const localAction = parseLocalMergeCommand();
    if (localAction) {
      return {
        reply: `Merging ${localAction.docIds.length} documents into "${localAction.newTitle}"...`,
        action: localAction
      };
    }
    throw new Error(`AI could not process the request (${aiResp.error}). Try selecting 1–3 specific documents and asking again.`);
  }

  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        reply: parsed.reply || rawText,
        action: parsed.action || { type: 'none' }
      };
    } catch {
      // Fall through to rawText
    }
  }

  return {
    reply: rawText,
    action: { type: 'none' }
  };
};

/**
 * AI Case Intelligence Engine:
 * Analyzes a client folder using its documents, staff updates, and similar historical KTR cases
 * to produce Pros, Cons, Missing Docs, Possible Banker Queries, Suggestions, and Similar Case Comparisons.
 */
exports.runCaseIntelligenceAnalysis = async ({ folder, historicalFolders = [], uploadsDir }) => {
  const path = require('path');
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const docs = folder?.documents || [];
  const updates = folder?.caseUpdates || [];

  // 1. Score & select top 5 similar historical KTR cases (only verifiedForLearning !== false)
  const targetType = (folder.caseType || '').toLowerCase();
  const targetAmt = Number(folder.caseAmount) || 0;
  const similarScored = (historicalFolders || [])
    .filter(h => String(h._id) !== String(folder._id) && h.caseOutcome?.verifiedForLearning !== false)
    .map(h => {
      let score = 0;
      const hType = (h.caseType || '').toLowerCase();
      if (targetType && hType) {
        if (hType === targetType) score += 15;
        else if (hType.includes(targetType) || targetType.includes(hType)) score += 10;
        else {
          const tWords = targetType.split(/\s+/).filter(w => w.length > 2);
          const overlap = tWords.filter(w => hType.includes(w)).length;
          score += overlap * 4;
        }
      }
      const hAmt = Number(h.caseAmount) || 0;
      if (targetAmt > 0 && hAmt > 0) {
        const ratio = Math.min(targetAmt, hAmt) / Math.max(targetAmt, hAmt);
        score += Math.round(ratio * 8);
      }
      if (h.caseOutcome?.status && h.caseOutcome.status !== 'In Progress') score += 5;
      if ((h.caseUpdates || []).length > 0) score += 4;
      return { h, score };
    })
    .filter(x => x.score > 0 || (x.h.caseUpdates || []).length > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const fallbackSimilar = similarScored.map(({ h }) => {
    const queries = (h.caseUpdates || []).filter(u => u.updateType === 'banker_query' || u.updateType === 'pending_doc');
    const resolutions = (h.caseUpdates || []).filter(u => u.updateType === 'response' || u.updateType === 'correction' || u.updateType === 'sanction');
    return {
      folderId: h._id,
      clientName: h.clientName,
      caseType: h.caseType || 'Loan Case',
      caseAmount: Number(h.caseAmount) || 0,
      outcomeStatus: h.caseOutcome?.status || 'In Progress',
      challenges: queries.map(q => q.details).slice(0, 2).join('; ') || h.caseOutcome?.rejectionReason || 'Standard underwriting checks',
      solutions: resolutions.map(r => r.details).slice(0, 2).join('; ') || h.caseOutcome?.finalResolution || 'Completed documentation & clarification',
      bankResponse: h.caseOutcome?.bankName ? `${h.caseOutcome.bankName} — ${h.caseOutcome.status}` : (h.caseOutcome?.status || 'In Progress')
    };
  });

  // 2. Local rule-based baseline (used if Gemini key is missing or fails)
  const buildLocalAnalysis = () => {
    const cats = docs.map(d => (d.detectedCategory || d.aiTitle || '').toLowerCase());
    const hasPan = cats.some(c => /pan/.test(c));
    const hasAadhaar = cats.some(c => /aadhaa?r/.test(c));
    const hasItr = cats.some(c => /itr|computation/.test(c));
    const hasBank = cats.some(c => /bank|statement/.test(c));
    const hasProperty = cats.some(c => /property|registry|deed|map|sanction/.test(c));
    const unreadableDocs = docs.filter(d => d.isReadable === false);

    const pros = [];
    const cons = [];
    const missingDocs = [];
    const possibleBankerQueries = [];
    const suggestions = [];

    if (hasPan && hasAadhaar) pros.push(`Core KYC (PAN & Aadhaar) uploaded (${docs.filter(d => /pan|aadhaa?r/i.test(d.detectedCategory || '')).length} doc(s)).`);
    if (hasItr) pros.push('Income tax / Computation records are available for eligibility calculation.');
    if (hasBank) pros.push('Bank Statement uploaded to verify cash-flow and EMI servicing.');
    if (folder.caseAmount > 0) pros.push(`Target loan requirement clearly specified (${folder.caseType || 'Loan'} — ₹${Number(folder.caseAmount).toLocaleString('en-IN')}).`);
    if (pros.length === 0) pros.push('Client folder created with initial profile details.');

    if (!hasPan) missingDocs.push('PAN Card is missing.');
    if (!hasAadhaar) missingDocs.push('Aadhaar Card is missing.');
    if (!hasItr) missingDocs.push('Latest 2–3 Years ITR & Computation of Income missing.');
    if (!hasBank) missingDocs.push('Last 6–12 Months Bank Statement missing.');
    if (/home|lap|property|bt|mortgage/i.test(targetType) && !hasProperty) {
      missingDocs.push('Property Chain / Registry / Sanction Letter missing for secured/BT case.');
    }
    if (unreadableDocs.length > 0) {
      cons.push(`${unreadableDocs.length} uploaded document(s) flagged as not clearly readable (${unreadableDocs.map(d => d.aiTitle).join(', ')}).`);
      suggestions.push('Re-upload clearer scans for flagged unreadable documents before sharing with banker.');
    }
    if (missingDocs.length > 0) {
      cons.push(`${missingDocs.length} key document category(ies) still pending, which may delay bank login.`);
    }

    const openQueries = updates.filter(u => u.updateType === 'banker_query' && u.status !== 'resolved');
    if (openQueries.length > 0) {
      cons.push(`${openQueries.length} open banker query/objection needs resolution.`);
    }

    possibleBankerQueries.push('Verification of 6–12 month Average Bank Balance & regular EMI/ECS obligations.');
    if (/bt|balance\s*transfer/i.test(targetType)) {
      possibleBankerQueries.push('Existing lender Sanction Letter, 12-month repayment track & Foreclosure/LOD list.');
    }
    if (hasItr) {
      possibleBankerQueries.push('Consistency between ITR/Computation income and bank statement credits.');
    }

    if (missingDocs.length > 0) suggestions.push('Complete missing documents first and arrange serial order before generating Banker Share Link.');
    suggestions.push('Use Ask AI to calculate 3-year average ITR income and 6-month Average Bank Balance before bank submission.');

    return {
      pros,
      cons: cons.length ? cons : ['No major red flags detected from metadata; verify financial ratios inside documents.'],
      missingDocs,
      possibleBankerQueries,
      suggestions,
      factsVsAssumptions: `Facts: ${docs.length} document(s) uploaded, ${updates.length} staff update(s) logged. Assumptions: Standard bank underwriting checklist applied for ${folder.caseType || 'Loan'} cases.`,
      confidenceNote: apiKey ? 'Baseline Rule Analysis (AI retry available)' : 'Local Rule Analysis (Configure GEMINI_API_KEY for deep document-level intelligence)',
      similarCases: fallbackSimilar,
      lastAnalyzedAt: new Date()
    };
  };

  if (!apiKey) {
    return buildLocalAnalysis();
  }

  const docListText = docs.map((d, idx) =>
    `#${idx + 1} "${d.aiTitle}" | Category: ${d.detectedCategory} | Readable: ${d.isReadable === false ? 'NO (Unclear)' : 'Yes'}${d.extractedTextSnippet ? ` | Snippet: ${d.extractedTextSnippet.replace(/\s+/g, ' ').slice(0, 220)}` : ''}`
  ).join('\n');

  const updatesText = updates.map(u =>
    `- [${u.updateType}] ${u.title ? u.title + ': ' : ''}${u.details} (Status: ${u.status || 'open'})`
  ).join('\n');

  const historyText = fallbackSimilar.map((s, i) =>
    `Case ${i + 1}: ${s.clientName} | ${s.caseType} | ₹${s.caseAmount} | Outcome: ${s.outcomeStatus} | Challenges: ${s.challenges} | Solutions: ${s.solutions} | Bank: ${s.bankResponse}`
  ).join('\n');

  const promptText = `You are KTR Consultants' Senior Loan Underwriting & Case Intelligence AI.
Analyze this client case using ONLY verified facts from the case profile, documents, staff updates, and KTR's similar historical cases.

Current Case:
- Client: ${folder.clientName} | DOB: ${folder.dob || 'N/A'} | Case Type: ${folder.caseType || 'N/A'} | Amount: ₹${folder.caseAmount || 0}
- Outcome Status: ${folder.caseOutcome?.status || 'In Progress'}

Uploaded Documents (${docs.length}):
${docListText || '(None yet)'}

Staff Updates / Queries / Observations (${updates.length}):
${updatesText || '(None yet)'}

Similar Historical KTR Cases:
${historyText || '(No historical cases matched yet)'}

Return ONLY valid JSON with concise, actionable, evidence-based bullet points:
{
  "pros": ["..."],
  "cons": ["..."],
  "missingDocs": ["..."],
  "possibleBankerQueries": ["..."],
  "suggestions": ["..."],
  "factsVsAssumptions": "Clear 2-3 sentence distinction between verified facts from documents/history vs assumptions.",
  "confidenceNote": "High / Medium / Low with brief reason"
}`;

  const parts = [{ text: promptText }];
  const textOnlyParts = [{ text: promptText }];

  // Attach up to 2 key docs for deeper inspection (<= 5MB total)
  let totalBytes = 0;
  for (const d of docs.slice(0, 2)) {
    const filePath = path.join(uploadsDir, path.basename(d.fileUrl || ''));
    if (fs.existsSync(filePath)) {
      const st = fs.statSync(filePath);
      if (st.size <= 3 * 1024 * 1024 && totalBytes + st.size <= 5 * 1024 * 1024) {
        totalBytes += st.size;
        const mime = d.fileType === 'pdf' ? 'application/pdf' : 'image/jpeg';
        parts.push({ inlineData: { mimeType: mime, data: fs.readFileSync(filePath).toString('base64') } });
      }
    }
  }

  const aiResp = await callGeminiWithFallback({ apiKey, parts, textOnlyParts, timeoutMs: 45000 });
  if (aiResp.text) {
    const m = aiResp.text.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const parsed = JSON.parse(m[0]);
        return {
          pros: Array.isArray(parsed.pros) ? parsed.pros : [],
          cons: Array.isArray(parsed.cons) ? parsed.cons : [],
          missingDocs: Array.isArray(parsed.missingDocs) ? parsed.missingDocs : [],
          possibleBankerQueries: Array.isArray(parsed.possibleBankerQueries) ? parsed.possibleBankerQueries : [],
          suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
          factsVsAssumptions: parsed.factsVsAssumptions || '',
          confidenceNote: parsed.confidenceNote || 'Evidence-based AI Analysis',
          similarCases: fallbackSimilar,
          lastAnalyzedAt: new Date()
        };
      } catch {
        // Fallback below
      }
    }
  }

  return buildLocalAnalysis();
};
