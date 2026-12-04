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

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'page', 'date', 'name', 'number', 'pdf', 'jpg', 'png', 'scan', 'img', 'doc', 'document', 'file', 'copy']);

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

  // 1. Check staff-learned AiRenameMemory first
  let learnedExamples = [];
  try {
    learnedExamples = await AiRenameMemory.find().sort({ usageCount: -1, updatedAt: -1 }).limit(15);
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

Respond ONLY with valid JSON:
{"aiTitle": "...", "detectedCategory": "...", "detectedSubInfo": "..."}`;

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

        const rawText = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed.aiTitle) {
            return {
              aiTitle: parsed.aiTitle.trim(),
              detectedCategory: (parsed.detectedCategory || 'Document').trim(),
              detectedSubInfo: (parsed.detectedSubInfo || 'Gemini Vision AI').trim(),
              confidence: 'high'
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
