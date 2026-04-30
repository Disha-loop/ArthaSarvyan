/**
 * Module 1 — One-Click Claim Readiness Kit (PDF Generator)
 * PREMIUM VISUAL DESIGN — Gradient headers, modern typography, polished layout
 */
const PDFDocument = require('pdfkit');

const CHECKLISTS = {
  bank_account:['Death Certificate (original + 2 attested copies)','Your Photo ID — Aadhaar / PAN / Passport','Your Address Proof','Deceased\'s Passbook / Account Statement','Nomination proof (if registered)','Filled DA1 / DA2 Form (at bank branch)','Cancelled Cheque (your account, for NEFT)','Indemnity Bond on Rs.100 stamp paper (no nomination, < Rs.1L)','Succession Certificate from court (no nomination, > Rs.1L)'],
  mutual_fund: ['Death Certificate (original + 2 attested copies)','Your KYC — Aadhaar + PAN','Folio Statement of deceased','Transmission Request Form (from AMC)','Cancelled Cheque (your account)','Your Demat Account details (DP ID + Client ID)','Affidavit of Heirship (if no nomination)','Indemnity Bond (value > Rs.2L, no nomination)'],
  insurance:   ['Death Certificate (original + 2 attested copies)','Original Policy Document','Your Photo ID — Aadhaar / PAN','Your Address Proof','Cancelled Cheque (your account)','Claim Form (from insurer website or branch)','Medical Records / Hospital Certificate (if illness)','FIR + Post-Mortem Report (if accidental death)'],
  demat:       ['Death Certificate (original + 2 attested copies)','Your KYC — Aadhaar + PAN','Your Demat Account (DP ID + Client ID)','DIS (Delivery Instruction Slip) from broker','Transmission Request Form (from broker)','Affidavit of Heirship (if no nomination)','Succession Certificate (value > Rs.5L, no nomination)'],
  property:    ['Death Certificate (original + 2 attested copies)','Original Property Documents / Sale Deed','Will (if available) or Succession Certificate','Your Photo ID + Address Proof','Mutation Application Form (Sub-Registrar office)','Property Tax receipts','Legal Heir Certificate from Tehsildar'],
  vehicle:     ['Death Certificate (original + attested copy)','Original RC (Registration Certificate)','Your Photo ID + Address Proof','Form 31 (Transfer of Ownership) — from RTO','Insurance Certificate','PUC Certificate'],
  locker:      ['Death Certificate (original + 2 attested copies)','Your Photo ID Proof','Locker Key (if available)','Nomination proof (if registered)','Indemnity Bond (if no nomination)','Two witnesses required at time of opening'],
  other:       ['Death Certificate (original + 2 attested copies)','Your Photo ID + Address Proof','Succession Certificate from court','Affidavit of Heirship','Consult a lawyer for asset-specific requirements'],
};

const HELPLINES = { hdfc:'1800-202-6161', sbi:'1800-425-3800', icici:'1800-200-3344', axis:'1800-419-5959', lic:'022-68276827', zerodha:'080-40402020', groww:'1800-267-1234' };
const getHelpline = n => { if (!n) return null; const l = n.toLowerCase(); for (const [k,v] of Object.entries(HELPLINES)) if (l.includes(k)) return v; return null; };

const C = {
  primary:'#4f46e5', primaryL:'#6366f1', primaryXL:'#818cf8', primaryDark:'#3730a3',
  teal:'#0d9488', tealL:'#14b8a6', tealXL:'#5eead4',
  slate:'#1e293b', slateM:'#334155', slateL:'#64748b', slateXL:'#94a3b8',
  red:'#dc2626', redL:'#fca5a5', redBg:'#fef2f2', redDark:'#991b1b',
  green:'#16a34a', greenL:'#86efac', greenBg:'#f0fdf4', greenDark:'#15803d',
  amber:'#d97706', amberL:'#fcd34d', amberBg:'#fffbeb', amberDark:'#92400e',
  purple:'#7c3aed', purpleL:'#a78bfa',
  white:'#ffffff', offwhite:'#f8fafc', lightGray:'#f1f5f9', border:'#e2e8f0',
};

exports.generateClaimKit = (data) => {
  return new Promise((resolve, reject) => {
    const { deceased, nominee, assets, emergencyNote, requestId } = data;
    const doc = new PDFDocument({ margin: 0, size: 'A4', bufferPages: true });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end',  () => resolve(Buffer.concat(chunks)));
    doc.on('error', e => reject(e));

    const W = 595, H = 842, M = 44, CW = W - M * 2;
    const totalValue = assets.reduce((s,a) => s + parseFloat(a.estimated_value||0), 0);
    const genDate = new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' });
    const assetColors = [C.primaryL, C.teal, C.purple, C.amber, C.red, '#0891b2', C.green];

    // ══════════════════════════════════════════════════════════════════
    // HELPER FUNCTIONS
    // ══════════════════════════════════════════════════════════════════

    const gradientRect = (x, y, w, h, color1, color2) => {
      // Simulate gradient with layered rectangles
      const steps = 20;
      for (let i = 0; i < steps; i++) {
        const opacity = 1 - (i / steps) * 0.3;
        doc.rect(x, y + (h / steps) * i, w, h / steps).fillOpacity(opacity).fill(color1);
      }
      doc.fillOpacity(1);
    };

    const sectionHeader = (title, icon, accent) => {
      const y = doc.y + 8;
      doc.roundedRect(M, y, CW, 32, 4).fill(C.lightGray);
      doc.roundedRect(M, y, 6, 32, 3).fill(accent || C.primaryL);
      doc.fontSize(11).fillColor(accent || C.primaryL).font('Helvetica-Bold')
         .text(icon + '  ' + title, M + 16, y + 10, { width: CW - 20 });
      doc.y = y + 38;
    };

    const checkItem = (text, idx, checked = false) => {
      const y = doc.y;
      const bg = idx % 2 === 0 ? C.white : C.offwhite;
      doc.rect(M, y, CW, 20).fill(bg);
      
      // Checkbox
      if (checked) {
        doc.roundedRect(M + 8, y + 5, 11, 11, 2).fill(C.green);
        doc.fontSize(9).fillColor(C.white).font('Helvetica-Bold')
           .text('✓', M + 9, y + 5, { width: 11, align: 'center' });
      } else {
        doc.roundedRect(M + 8, y + 5, 11, 11, 2).strokeColor(C.slateXL).lineWidth(1.2).stroke();
      }
      
      doc.fontSize(9).fillColor(C.slate).font('Helvetica')
         .text(text, M + 26, y + 6, { width: CW - 32 });
      doc.y = y + 20;
    };

    const infoPill = (label, value, x, y, w, accent) => {
      doc.roundedRect(x, y, w, 24, 4).fill(C.offwhite);
      doc.roundedRect(x, y, 4, 24, 2).fill(accent || C.primaryL);
      doc.fontSize(7).fillColor(C.slateL).font('Helvetica-Bold')
         .text(label.toUpperCase(), x + 10, y + 4, { width: w - 14 });
      doc.fontSize(9.5).fillColor(C.slate).font('Helvetica-Bold')
         .text(String(value || 'N/A'), x + 10, y + 13, { width: w - 14 });
    };

    const stepBadge = (num, text, color) => {
      const y = doc.y;
      doc.circle(M + 12, y + 10, 10).fill(color || C.primaryL);
      doc.fontSize(9).fillColor(C.white).font('Helvetica-Bold')
         .text(String(num), M + 8, y + 5, { width: 10, align: 'center' });
      doc.fontSize(9.5).fillColor(C.slate).font('Helvetica')
         .text(text, M + 30, y + 5, { width: CW - 36 });
      doc.y = y + 24;
    };

    // ══════════════════════════════════════════════════════════════════
    // PAGE 1 — PREMIUM COVER PAGE
    // ══════════════════════════════════════════════════════════════════

    // Gradient background with geometric shapes
    gradientRect(0, 0, W, 200, C.primary, C.primaryDark);
    
    // Decorative circles
    doc.circle(W - 70, 40, 90).fillOpacity(0.1).fill(C.white);
    doc.circle(W - 30, 180, 70).fillOpacity(0.08).fill(C.white);
    doc.circle(70, 180, 60).fillOpacity(0.08).fill(C.white);
    doc.circle(30, 60, 40).fillOpacity(0.06).fill(C.white);
    doc.fillOpacity(1);

    // Logo & Title
    doc.fontSize(32).fillColor(C.white).font('Helvetica-Bold')
       .text('FINLIFE', M, 36, { align: 'center', width: CW });
    doc.fontSize(11).fillColor('rgba(255,255,255,0.8)').font('Helvetica')
       .text('Digital Legacy Vault', M, 76, { align: 'center', width: CW });
    
    // Accent line
    doc.roundedRect(W/2 - 50, 96, 100, 3, 2).fill(C.tealL);
    
    // Main title
    doc.fontSize(18).fillColor(C.white).font('Helvetica-Bold')
       .text('CLAIM READINESS KIT', M, 108, { align: 'center', width: CW });
    doc.fontSize(10).fillColor('rgba(255,255,255,0.7)').font('Helvetica')
       .text('Your complete guide to asset transfer & claim settlement', M, 134, { align: 'center', width: CW });
    
    // Metadata
    doc.fontSize(8.5).fillColor('rgba(255,255,255,0.55)').font('Helvetica')
       .text('Generated: ' + genDate + '   •   Ref: FINLIFE-' + requestId, M, 160, { align: 'center', width: CW });

    // Info cards
    const cardY = 216;
    const cardW = (CW - 12) / 2;
    
    // Deceased card
    doc.roundedRect(M, cardY, cardW, 110, 8).fill(C.redBg);
    doc.roundedRect(M, cardY, 6, 110, 4).fill(C.red);
    doc.fontSize(7.5).fillColor(C.redDark).font('Helvetica-Bold')
       .text('DECEASED ACCOUNT HOLDER', M + 16, cardY + 12);
    doc.fontSize(14).fillColor(C.slate).font('Helvetica-Bold')
       .text(deceased.full_name || 'N/A', M + 16, cardY + 28, { width: cardW - 24 });
    doc.fontSize(8.5).fillColor(C.slateL).font('Helvetica')
       .text(deceased.email || 'No email', M + 16, cardY + 50, { width: cardW - 24 });
    doc.fontSize(8.5).fillColor(C.slateM).font('Helvetica-Bold')
       .text(assets.length + ' Assets', M + 16, cardY + 70);
    doc.fontSize(8).fillColor(C.slateL).font('Helvetica')
       .text('Est. Value: Rs.' + totalValue.toLocaleString('en-IN'), M + 16, cardY + 86);

    // Claimant card
    const cx = M + cardW + 12;
    doc.roundedRect(cx, cardY, cardW, 110, 8).fill(C.greenBg);
    doc.roundedRect(cx, cardY, 6, 110, 4).fill(C.green);
    doc.fontSize(7.5).fillColor(C.greenDark).font('Helvetica-Bold')
       .text('CLAIMANT (NOMINEE)', cx + 16, cardY + 12);
    doc.fontSize(14).fillColor(C.slate).font('Helvetica-Bold')
       .text(nominee.requester_name || 'N/A', cx + 16, cardY + 28, { width: cardW - 24 });
    doc.fontSize(8.5).fillColor(C.slateL).font('Helvetica')
       .text(nominee.requester_email || 'No email', cx + 16, cardY + 50, { width: cardW - 24 });
    doc.fontSize(8.5).fillColor(C.slateM).font('Helvetica-Bold')
       .text('Relationship', cx + 16, cardY + 70);
    doc.fontSize(8).fillColor(C.slateL).font('Helvetica')
       .text(nominee.relationship || 'Not specified', cx + 16, cardY + 86);

    // Important notice
    const noticeY = cardY + 122;
    doc.roundedRect(M, noticeY, CW, 32, 6).fill(C.amberBg);
    doc.roundedRect(M, noticeY, 5, 32, 3).fill(C.amber);
    doc.fontSize(8.5).fillColor(C.amberDark).font('Helvetica-Bold')
       .text('⚠️  IMPORTANT NOTICE', M + 14, noticeY + 6);
    doc.fontSize(8).fillColor(C.amberDark).font('Helvetica')
       .text('This kit is a guide. Values are estimates. Consult a legal professional for complex cases.', M + 14, noticeY + 18, { width: CW - 20 });

    // Asset summary
    doc.y = noticeY + 44;
    sectionHeader('ASSET SUMMARY', '📊', C.primaryL);

    const tableY = doc.y;
    doc.roundedRect(M, tableY, CW, 22, 4).fill(C.slate);
    [['Asset Name',M+10,140],['Type',M+154,70],['Institution',M+228,110],['Value',M+342,76],['Nominee',M+422,CW-422+M]].forEach(([lbl,x,w]) => {
      doc.fontSize(8).fillColor(C.white).font('Helvetica-Bold').text(lbl, x, tableY + 7, { width: w });
    });
    doc.y = tableY + 22;

    assets.forEach((a, i) => {
      const ry = doc.y;
      const rowBg = i % 2 === 0 ? C.white : C.offwhite;
      doc.rect(M, ry, CW, 20).fill(rowBg);
      doc.rect(M, ry, 4, 20).fill(assetColors[i % assetColors.length]);
      
      doc.fontSize(8.5).fillColor(C.slate).font('Helvetica')
         .text(a.asset_name||'N/A', M+10, ry+6, { width:140 });
      doc.text((a.asset_type||'').replace(/_/g,' '), M+154, ry+6, { width:70 });
      doc.text(a.institution_name||'N/A', M+228, ry+6, { width:110 });
      doc.text('₹'+parseFloat(a.estimated_value||0).toLocaleString('en-IN'), M+342, ry+6, { width:76 });
      doc.fillColor(a.nominee_name ? C.green : C.red).font('Helvetica-Bold')
         .text(a.nominee_name ? '✓ '+a.nominee_name : '✗ Missing', M+422, ry+6, { width:CW-422+M });
      doc.y = ry + 20;
    });

    // Emergency instructions
    if (emergencyNote && emergencyNote.trim()) {
      doc.moveDown(0.8);
      sectionHeader('EMERGENCY INSTRUCTIONS', '📝', C.teal);
      const noteY = doc.y;
      doc.roundedRect(M, noteY, CW, 76, 6).fill('#f0fdfa');
      doc.roundedRect(M, noteY, 5, 76, 3).fill(C.teal);
      doc.fontSize(9.5).fillColor(C.slate).font('Helvetica')
         .text(emergencyNote.substring(0, 380) + (emergencyNote.length > 380 ? '...' : ''),
               M + 16, noteY + 10, { width: CW - 24, lineGap: 4 });
      doc.y = noteY + 82;
    }

    // ══════════════════════════════════════════════════════════════════
    // PAGES 2+ — PER-ASSET SECTIONS
    // ══════════════════════════════════════════════════════════════════
    assets.forEach((asset, idx) => {
      doc.addPage();
      const accent = assetColors[idx % assetColors.length];
      const assetType = asset.asset_type || 'other';
      const checklist = CHECKLISTS[assetType] || CHECKLISTS.other;
      const helpline = getHelpline(asset.institution_name);
      const assetVal = parseFloat(asset.estimated_value || 0);

      // Premium header with gradient effect
      gradientRect(0, 0, W, 90, accent, C.slate);
      doc.circle(W - 50, 10, 80).fillOpacity(0.12).fill(C.white).fillOpacity(1);
      
      doc.fontSize(8.5).fillColor('rgba(255,255,255,0.65)').font('Helvetica')
         .text('Asset ' + (idx+1) + ' of ' + assets.length + '  •  FINLIFE-' + requestId, M, 12, { align:'right', width:CW });
      doc.fontSize(17).fillColor(C.white).font('Helvetica-Bold')
         .text(asset.asset_name || 'Asset', M, 24);
      doc.fontSize(10).fillColor('rgba(255,255,255,0.85)').font('Helvetica')
         .text(assetType.replace(/_/g,' ').toUpperCase() + '  •  ' + (asset.institution_name||'N/A') + '  •  ₹' + assetVal.toLocaleString('en-IN'), M, 50);
      
      doc.y = 106;

      // Info pills
      const pillW = (CW - 16) / 4;
      infoPill('Institution', asset.institution_name||'N/A', M, doc.y, pillW, accent);
      infoPill('Account Ref', asset.account_reference ? '****'+String(asset.account_reference).slice(-4) : 'N/A', M+pillW+5, doc.y, pillW, accent);
      infoPill('Nominee', asset.nominee_name||'NOT SET', M+pillW*2+10, doc.y, pillW, asset.nominee_name ? C.green : C.red);
      infoPill('Helpline', helpline||'See website', M+pillW*3+15, doc.y, pillW, C.teal);
      doc.y += 32;

      // Nominee warning
      if (!asset.nominee_name) {
        const warnY = doc.y;
        doc.roundedRect(M, warnY, CW, 30, 6).fill(C.redBg);
        doc.roundedRect(M, warnY, 5, 30, 3).fill(C.red);
        doc.fontSize(9).fillColor(C.redDark).font('Helvetica-Bold')
           .text('⚠️  WARNING: No nominee registered', M+14, warnY+6);
        doc.fontSize(8.5).fillColor(C.redDark).font('Helvetica')
           .text('Family may need Succession Certificate from court (6-12 months, ₹20,000-50,000+)', M+14, warnY+18, { width:CW-20 });
        doc.y = warnY + 36;
      }

      // Claim letter
      doc.moveDown(0.5);
      sectionHeader('PRE-FILLED CLAIM LETTER', '✉️', accent);
      
      const letterDate = new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' });
      const letter = `Date: ${letterDate}

To,
The Branch Manager / Claims Department
${asset.institution_name||'[Institution Name]'}
[Branch Address]

Subject: Claim / Transfer Request for ${asset.asset_name}

Dear Sir/Madam,

I, ${nominee.requester_name}, ${nominee.relationship||'nominee/legal heir'} of the late ${deceased.full_name}, hereby request you to process the claim/transfer of the above-mentioned asset.

Asset Details:
  Name        : ${asset.asset_name}
  Type        : ${assetType.replace(/_/g,' ')}
  Reference   : ${asset.account_reference ? '****'+String(asset.account_reference).slice(-4) : '[Account Number]'}
  Est. Value  : ₹${assetVal.toLocaleString('en-IN')}

Claimant Details:
  Name        : ${nominee.requester_name}
  Relationship: ${nominee.relationship||'[Relationship]'}
  Email       : ${nominee.requester_email}
  Reference   : FINLIFE-${requestId}

I am enclosing all required documents as per the checklist below.
Kindly process this at the earliest and contact me at ${nominee.requester_email}.

Yours faithfully,
${nominee.requester_name}

Signature: _______________________   Date: _______________`;

      const letterY = doc.y;
      doc.roundedRect(M, letterY, CW, 4, 2).fill(accent);
      doc.rect(M, letterY+4, CW, 210).fill('#fafafa');
      doc.fontSize(8.5).fillColor(C.slate).font('Courier')
         .text(letter, M+12, letterY+12, { width:CW-24, lineGap:2 });
      doc.y = letterY + 220;

      // Document checklist
      doc.moveDown(0.5);
      sectionHeader('DOCUMENT CHECKLIST', '📋', accent);
      doc.fontSize(8.5).fillColor(C.slateL).font('Helvetica')
         .text('✓ Tick each item as you collect it before visiting the institution:', M, doc.y, { width:CW });
      doc.moveDown(0.4);
      checklist.forEach((item, i) => checkItem(item, i, false));

      // Next steps
      doc.moveDown(0.6);
      sectionHeader('NEXT STEPS', '🚀', accent);
      [
        'Collect all documents from the checklist above',
        'Visit ' + (asset.institution_name||'the institution') + ' branch with originals + photocopies',
        'Submit this claim letter along with the documents',
        'Get an acknowledgement receipt with date and reference number',
        'Follow up after 15 days if no response',
        helpline ? 'Call helpline: ' + helpline + ' for any queries' : 'Contact institution customer care for guidance',
      ].forEach((s, i) => stepBadge(i+1, s, accent));
    });

    // ══════════════════════════════════════════════════════════════════
    // LAST PAGE — CONTACTS & RESOURCES
    // ══════════════════════════════════════════════════════════════════
    doc.addPage();
    gradientRect(0, 0, W, 76, C.slate, C.slateM);
    doc.fontSize(17).fillColor(C.white).font('Helvetica-Bold')
       .text('IMPORTANT CONTACTS & RESOURCES', M, 24, { align:'center', width:CW });
    doc.fontSize(9.5).fillColor('rgba(255,255,255,0.7)').font('Helvetica')
       .text('Keep this page handy during the claim process', M, 50, { align:'center', width:CW });
    
    doc.y = 92;
    sectionHeader('NATIONAL HELPLINES', '📞', C.primaryL);

    [
      ['Banking Ombudsman (RBI)','14448','Complaints against banks',C.primaryL],
      ['SEBI Helpline','1800-266-7575','Demat / stock complaints',C.teal],
      ['IRDAI Insurance','155255','Insurance claim disputes',C.purple],
      ['Cyber Crime','1930','Fraud / unauthorized transactions',C.red],
      ['Legal Aid Services','15100','Free legal help',C.green],
      ['RBI Complaint Portal','cms.rbi.org.in','Online banking complaints',C.amber],
    ].forEach(([name, number, desc, color], i) => {
      const hy = doc.y;
      const rowBg = i % 2 === 0 ? C.white : C.offwhite;
      doc.rect(M, hy, CW, 26).fill(rowBg);
      doc.roundedRect(M, hy, 5, 26, 3).fill(color);
      
      doc.fontSize(9.5).fillColor(C.slate).font('Helvetica-Bold')
         .text(name, M+14, hy+8, { width:170 });
      doc.roundedRect(M+188, hy+6, 94, 15, 4).fill(color);
      doc.fontSize(9).fillColor(C.white).font('Helvetica-Bold')
         .text(number, M+190, hy+9, { width:90, align:'center' });
      doc.fontSize(8.5).fillColor(C.slateL).font('Helvetica')
         .text(desc, M+290, hy+9, { width:CW-294 });
      doc.y = hy + 26;
    });

    doc.moveDown(0.8);
    sectionHeader('SUCCESSION CERTIFICATE GUIDE', '⚖️', C.amber);
    [
      'File a petition in the District Court of the deceased\'s last residence',
      'Attach: Death Certificate, Relationship proof, List of assets',
      'Court issues notice to other potential heirs (30-day period)',
      'If no objection, court grants Succession Certificate',
      'Timeline: 3-6 months  •  Cost: ₹2,000-50,000 (court fees + lawyer)',
      'Alternative: Legal Heir Certificate from Tehsildar (faster, for smaller assets)',
    ].forEach((s, i) => stepBadge(i+1, s, C.amber));

    doc.moveDown(0.8);
    const portalY = doc.y;
    doc.roundedRect(M, portalY, CW, 62, 8).fill(C.offwhite);
    doc.roundedRect(M, portalY, 6, 62, 4).fill(C.primaryL);
    doc.roundedRect(M, portalY, CW, 5, 4).fill(C.primaryL);
    doc.fontSize(11).fillColor(C.primaryL).font('Helvetica-Bold')
       .text('🔗  Return to FINLIFE Heir Access Portal', M+16, portalY+14);
    doc.fontSize(9).fillColor(C.slateL).font('Helvetica')
       .text('Reference ID: FINLIFE-' + requestId, M+16, portalY+32);
    doc.fontSize(8.5).fillColor(C.slateL)
       .text((process.env.APP_URL||'http://localhost:5000') + '/pages/heir-access.html?tab=verify&request_id=' + requestId, M+16, portalY+46, { width:CW-24 });

    // Footer on every page
    const total = doc.bufferedPageRange().count;
    for (let i = 0; i < total; i++) {
      doc.switchToPage(i);
      doc.rect(0, H-30, W, 30).fill(C.slate);
      doc.fontSize(7.5).fillColor('rgba(255,255,255,0.55)').font('Helvetica')
         .text('FINLIFE Legacy Vault  •  Claim Readiness Kit  •  Page ' + (i+1) + ' of ' + total + '  •  Ref: FINLIFE-' + requestId + '  •  ' + genDate,
               M, H-19, { align:'center', width:CW });
    }

    doc.end();
  });
};
