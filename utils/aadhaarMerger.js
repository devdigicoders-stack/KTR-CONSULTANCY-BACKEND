const fs = require('fs');
const path = require('path');

/**
 * Merges 2+ Aadhaar files (PDF, JPG, PNG) into a single A4-fitted PDF using pdf-lib.
 * Returns { filename, fileUrl, fileSize } on success, or null if pdf-lib is unavailable / merge fails.
 */
exports.mergeAadhaarFilesToPdf = async (fileItems, uploadsDir, prefix = 'smart-aadhaar') => {
  if (!fileItems || fileItems.length < 2) return null;

  let PDFDocument;
  try {
    ({ PDFDocument } = require('pdf-lib'));
  } catch (err) {
    console.warn('pdf-lib not installed in backend yet, skipping Aadhaar merge:', err.message);
    return null;
  }

  try {
    const outPdf = await PDFDocument.create();
    const A4_W = 595.28;
    const A4_H = 841.89;
    const MARGIN = 24;
    // Standard CR80 ID card dimensions on A4 (85.6mm x 54mm -> ~242.65pt x 153.07pt)
    const ID_W = 242.65;
    const ID_H = 153.07;
    let addedAny = false;
    const embeddedImages = [];

    for (const item of fileItems) {
      const fullPath = item.filePath || (item.fileUrl ? path.join(uploadsDir, path.basename(item.fileUrl)) : null);
      if (!fullPath || !fs.existsSync(fullPath)) continue;

      const bytes = fs.readFileSync(fullPath);
      const lower = fullPath.toLowerCase();

      if (lower.endsWith('.pdf')) {
        try {
          const srcPdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
          const copied = await outPdf.copyPages(srcPdf, srcPdf.getPageIndices());
          copied.forEach(p => outPdf.addPage(p));
          addedAny = true;
        } catch (pdfErr) {
          console.warn('Could not merge PDF part in Aadhaar:', pdfErr.message);
        }
      } else {
        try {
          const isPngMagic = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
          const isJpgMagic = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
          let img = null;
          if (isPngMagic) {
            img = await outPdf.embedPng(bytes);
          } else if (isJpgMagic || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
            img = await outPdf.embedJpg(bytes);
          } else if (lower.endsWith('.png')) {
            img = await outPdf.embedPng(bytes);
          }
          if (!img) continue;
          embeddedImages.push(img);
        } catch (imgErr) {
          console.warn('Could not embed image part in Aadhaar:', imgErr.message);
        }
      }
    }

    // Place Aadhaar images at standard ID card size (Front + Back on 1 A4 page)
    if (embeddedImages.length > 0) {
      const gapY = 28;
      for (let i = 0; i < embeddedImages.length; i += 2) {
        const page = outPdf.addPage([A4_W, A4_H]);
        const pair = embeddedImages.slice(i, i + 2);
        const totalBlockH = pair.length * ID_H + (pair.length - 1) * gapY;
        const startTopY = A4_H - (A4_H - totalBlockH) / 2;

        pair.forEach((img, slotIdx) => {
          const { width, height } = img.scale(1);
          const boxX = (A4_W - ID_W) / 2;
          const boxY = startTopY - (slotIdx + 1) * ID_H - slotIdx * gapY;
          const ratio = Math.min(ID_W / width, ID_H / height);
          const drawW = width * ratio;
          const drawH = height * ratio;
          page.drawImage(img, {
            x: boxX + (ID_W - drawW) / 2,
            y: boxY + (ID_H - drawH) / 2,
            width: drawW,
            height: drawH
          });
        });
        addedAny = true;
      }
    }

    if (!addedAny || outPdf.getPageCount() === 0) return null;

    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
    const filename = `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e9)}.pdf`;
    const outPath = path.join(uploadsDir, filename);
    const outBytes = await outPdf.save();
    fs.writeFileSync(outPath, outBytes);

    return {
      filename,
      fileUrl: `/uploads/${filename}`,
      fileSize: outBytes.byteLength
    };
  } catch (err) {
    console.error('mergeAadhaarFilesToPdf error:', err);
    return null;
  }
};
