/**
 * Module 3 — Digital Succession Dossier (Legal Templates)
 * Generates auto-filled, legally structured documents for nominees.
 * All templates follow standard Indian legal formats.
 */

const PDFDocument = require('pdfkit');

// ── Template definitions ──────────────────────────────────────────────────────
const TEMPLATES = {

  indemnity_bond: {
    title: 'Indemnity Bond',
    description: 'Required by banks for releasing funds without Succession Certificate (accounts < ₹1L)',
    stamp_paper: '₹100 stamp paper, notarized',
    build: (d) => `INDEMNITY BOND

This Indemnity Bond is executed on this ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })} by:

${d.nominee_name}
${d.nominee_relationship ? `(${d.nominee_relationship} of the deceased)` : ''}
Hereinafter referred to as "the Indemnifier"

IN FAVOUR OF:

${d.institution_name || '[Institution Name]'}
${d.institution_address || '[Branch Address]'}
Hereinafter referred to as "the Bank/Institution"

WHEREAS:

1. ${d.deceased_name} (hereinafter "the Deceased") was the holder of 
   ${d.asset_name} bearing reference ${d.account_ref || '[Account/Policy Number]'} 
   with ${d.institution_name || '[Institution Name]'}.

2. The Deceased passed away on [Date of Death], leaving behind the 
   above-mentioned account/asset.

3. The Indemnifier claims to be the nominee/legal heir entitled to 
   receive the balance/proceeds of the said account/asset.

4. The estimated value of the asset is ₹${Number(d.estimated_value || 0).toLocaleString('en-IN')}.

NOW THEREFORE, in consideration of ${d.institution_name || 'the Institution'} 
releasing the said amount/asset to the Indemnifier without insisting on a 
Succession Certificate or Probate, the Indemnifier hereby:

a) Indemnifies and keeps indemnified ${d.institution_name || 'the Institution'} 
   against all claims, demands, actions, suits, proceedings, losses, damages, 
   costs, charges and expenses that may arise from such release.

b) Undertakes to refund the said amount if any other person establishes a 
   superior legal claim to the same.

c) Confirms that no other person has any claim or interest in the said asset.

SIGNED AND DELIVERED by the within-named Indemnifier:

Signature: _______________________
Name: ${d.nominee_name}
Date: ___________________________
Place: __________________________

WITNESS 1:
Signature: _______________________
Name: ___________________________
Address: ________________________

WITNESS 2:
Signature: _______________________
Name: ___________________________
Address: ________________________

[To be executed on ₹100 stamp paper and notarized by a Notary Public]
[FINLIFE Reference: ${d.reference_id}]`
  },

  affidavit_heirship: {
    title: 'Affidavit of Heirship',
    description: 'Declares legal heirship when no nomination exists. Required by most institutions.',
    stamp_paper: '₹100 stamp paper, notarized',
    build: (d) => `AFFIDAVIT OF HEIRSHIP

I, ${d.nominee_name}, ${d.nominee_relationship ? d.nominee_relationship + ' of the late ' + d.deceased_name : 'legal heir of the late ' + d.deceased_name}, 
aged [Age] years, residing at [Your Address], do hereby solemnly affirm and state as follows:

1. That ${d.deceased_name} (hereinafter "the Deceased") was my 
   ${d.nominee_relationship || '[relationship]'} who passed away on [Date of Death] 
   at [Place of Death].

2. That the Deceased was the holder of the following asset(s):
   Asset Name    : ${d.asset_name}
   Institution   : ${d.institution_name || '[Institution Name]'}
   Reference No. : ${d.account_ref || '[Account/Policy Number]'}
   Estimated Value: ₹${Number(d.estimated_value || 0).toLocaleString('en-IN')}

3. That the Deceased died ${d.will_exists ? 'leaving a valid Will dated [Will Date]' : 'intestate (without a Will)'}.

4. That the legal heirs of the Deceased are as follows:
   a) [Name] — [Relationship] — [Age]
   b) [Name] — [Relationship] — [Age]
   (Add all legal heirs)

5. That I am entitled to receive the said asset as the nominee/legal heir.

6. That no other person has any claim or interest in the said asset.

7. That the contents of this Affidavit are true and correct to the best 
   of my knowledge and belief.

DEPONENT: ${d.nominee_name}
Signature: _______________________
Date: ___________________________
Place: __________________________

SWORN before me on this _______ day of _____________, 20___

Notary Public / Oath Commissioner
[Seal & Signature]

[FINLIFE Reference: ${d.reference_id}]`
  },

  mf_transmission: {
    title: 'Mutual Fund Transmission Request',
    description: 'Standard transmission request letter for AMCs to transfer MF units to nominee.',
    stamp_paper: 'Plain paper, no stamp required',
    build: (d) => `MUTUAL FUND TRANSMISSION REQUEST LETTER

Date: ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}

To,
The Registrar / Transfer Agent
${d.institution_name || '[AMC / Registrar Name]'}
[AMC Address]

Subject: Request for Transmission of Mutual Fund Units — Folio No. [Folio Number]

Dear Sir/Madam,

I, ${d.nominee_name}, ${d.nominee_relationship || 'nominee/legal heir'} of the late 
${d.deceased_name}, hereby request transmission of the mutual fund units held 
in the following folio to my name:

DECEASED UNIT HOLDER DETAILS:
  Name          : ${d.deceased_name}
  Folio Number  : [Folio Number]
  Fund Name     : ${d.asset_name}
  AMC           : ${d.institution_name || '[AMC Name]'}
  Estimated Value: ₹${Number(d.estimated_value || 0).toLocaleString('en-IN')}

CLAIMANT (NOMINEE/HEIR) DETAILS:
  Name          : ${d.nominee_name}
  Relationship  : ${d.nominee_relationship || '[Relationship]'}
  PAN           : [Your PAN Number]
  Bank Account  : [Your Bank Account Number]
  IFSC Code     : [Your Bank IFSC]
  Demat Account : [Your DP ID and Client ID] (if units to be transferred in demat)

DOCUMENTS ENCLOSED:
  1. ☐ Death Certificate (attested copy)
  2. ☐ Claimant's KYC documents (Aadhaar + PAN)
  3. ☐ Cancelled cheque / Bank statement
  4. ☐ Indemnity Bond (if value > ₹2 lakh and no nomination)
  5. ☐ Affidavit of Heirship (if no nomination registered)

I request you to process this transmission at the earliest and credit the 
units/redemption proceeds to my account.

Yours faithfully,
Signature: _______________________
Name: ${d.nominee_name}
Date: ___________________________
Contact: ${d.nominee_email || '[Your Email]'}

[FINLIFE Reference: ${d.reference_id}]`
  },

  insurance_claim: {
    title: 'Insurance Claim Initiation Letter',
    description: 'Formal claim initiation letter for life/health insurance policies.',
    stamp_paper: 'Plain paper, no stamp required',
    build: (d) => `INSURANCE CLAIM INITIATION LETTER

Date: ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}

To,
The Claims Manager
${d.institution_name || '[Insurance Company Name]'}
[Branch Address]

Subject: Claim under Policy No. [Policy Number] — Death of Life Assured

Dear Sir/Madam,

I, ${d.nominee_name}, ${d.nominee_relationship || 'nominee'} under the above policy, 
hereby submit this claim for the death benefit/proceeds of the insurance policy 
held by the late ${d.deceased_name}.

POLICY DETAILS:
  Policy Name     : ${d.asset_name}
  Insurance Company: ${d.institution_name || '[Company Name]'}
  Policy Number   : [Policy Number]
  Sum Assured     : ₹${Number(d.estimated_value || 0).toLocaleString('en-IN')}
  Date of Commencement: [Policy Start Date]

LIFE ASSURED (DECEASED) DETAILS:
  Name            : ${d.deceased_name}
  Date of Death   : [Date of Death]
  Cause of Death  : [Natural / Accidental / Illness]
  Place of Death  : [Hospital / Home / Other]

CLAIMANT (NOMINEE) DETAILS:
  Name            : ${d.nominee_name}
  Relationship    : ${d.nominee_relationship || '[Relationship]'}
  Contact         : ${d.nominee_email || '[Email]'}
  Bank Account    : [Account Number]
  IFSC Code       : [IFSC]

DOCUMENTS ENCLOSED:
  1. ☐ Original Policy Document
  2. ☐ Death Certificate (original + attested copy)
  3. ☐ Claimant's Photo ID (Aadhaar/PAN)
  4. ☐ Claimant's Address Proof
  5. ☐ Cancelled Cheque / Bank Passbook
  6. ☐ Medical Records / Hospital Certificate (if illness-related)
  7. ☐ FIR / Post-Mortem Report (if accidental death)
  8. ☐ Employer Certificate (if applicable)

I request you to process this claim at the earliest and settle the 
claim amount to my bank account as provided above.

Yours faithfully,
Signature: _______________________
Name: ${d.nominee_name}
Date: ___________________________

[FINLIFE Reference: ${d.reference_id}]`
  },

  demat_transmission: {
    title: 'Demat Account Transmission Form',
    description: 'Request to transfer securities from deceased\'s demat account to nominee\'s account.',
    stamp_paper: 'Plain paper, no stamp required',
    build: (d) => `DEMAT ACCOUNT TRANSMISSION REQUEST

Date: ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}

To,
The Depository Participant (DP)
${d.institution_name || '[Broker / DP Name]'}
[Branch Address]

Subject: Transmission of Securities from Demat Account of Late ${d.deceased_name}

Dear Sir/Madam,

I, ${d.nominee_name}, ${d.nominee_relationship || 'nominee/legal heir'} of the late 
${d.deceased_name}, request transmission of all securities held in the 
deceased's demat account to my demat account.

DECEASED ACCOUNT HOLDER DETAILS:
  Name            : ${d.deceased_name}
  DP ID           : [DP ID]
  Client ID       : [Client ID]
  Broker          : ${d.institution_name || '[Broker Name]'}
  Estimated Value : ₹${Number(d.estimated_value || 0).toLocaleString('en-IN')}

CLAIMANT (NOMINEE) DETAILS:
  Name            : ${d.nominee_name}
  Relationship    : ${d.nominee_relationship || '[Relationship]'}
  DP ID           : [Your DP ID]
  Client ID       : [Your Client ID]
  PAN             : [Your PAN]
  Contact         : ${d.nominee_email || '[Email]'}

DOCUMENTS ENCLOSED:
  1. ☐ Death Certificate (attested copy)
  2. ☐ Claimant's KYC (Aadhaar + PAN)
  3. ☐ Transmission Request Form (DIS — Delivery Instruction Slip)
  4. ☐ Affidavit of Heirship (if no nomination)
  5. ☐ Indemnity Bond (if no nomination)
  6. ☐ Succession Certificate (if value > ₹5 lakh and no nomination)

I request you to process this transmission and transfer all securities 
to my demat account at the earliest.

Yours faithfully,
Signature: _______________________
Name: ${d.nominee_name}
Date: ___________________________

[FINLIFE Reference: ${d.reference_id}]`
  },

  bank_claim: {
    title: 'Bank Account Claim Letter (DA1)',
    description: 'Claim letter for bank savings/FD accounts. Accompanies the DA1/DA2 form.',
    stamp_paper: 'Plain paper, no stamp required',
    build: (d) => `BANK ACCOUNT CLAIM LETTER

Date: ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}

To,
The Branch Manager
${d.institution_name || '[Bank Name]'}
[Branch Address]

Subject: Claim for Balance in Account of Late ${d.deceased_name}

Dear Sir/Madam,

I, ${d.nominee_name}, ${d.nominee_relationship || 'nominee'} of the late 
${d.deceased_name}, hereby apply for the release of the balance in the 
following account:

ACCOUNT DETAILS:
  Account Holder  : ${d.deceased_name}
  Account Name    : ${d.asset_name}
  Bank            : ${d.institution_name || '[Bank Name]'}
  Account Number  : ${d.account_ref || '[Account Number]'}
  Estimated Balance: ₹${Number(d.estimated_value || 0).toLocaleString('en-IN')}

CLAIMANT DETAILS:
  Name            : ${d.nominee_name}
  Relationship    : ${d.nominee_relationship || '[Relationship]'}
  Contact         : ${d.nominee_email || '[Email]'}
  Bank Account    : [Your Account Number for credit]
  IFSC            : [Your IFSC]

I am submitting the following documents along with this letter:
  1. ☐ Death Certificate (original + attested copy)
  2. ☐ My Photo ID Proof (Aadhaar/PAN)
  3. ☐ My Address Proof
  4. ☐ Passbook / Account Statement of deceased
  5. ☐ Nomination proof (if registered)
  6. ☐ Indemnity Bond (if no nomination, amount < ₹1L)
  7. ☐ Succession Certificate (if no nomination, amount > ₹1L)
  8. ☐ Cancelled Cheque (for NEFT credit)

Kindly process this claim and credit the balance to my account.

Yours faithfully,
Signature: _______________________
Name: ${d.nominee_name}
Date: ___________________________

[FINLIFE Reference: ${d.reference_id}]`
  },
};

// ── PDF Generator ─────────────────────────────────────────────────────────────
exports.generateTemplatePDF = (templateKey, data) => {
  return new Promise((resolve, reject) => {
    const template = TEMPLATES[templateKey];
    if (!template) return reject(new Error(`Template "${templateKey}" not found.`));

    const doc    = new PDFDocument({ margin: 60, size: 'A4' });
    const chunks = [];
    doc.on('data',  chunk => chunks.push(chunk));
    doc.on('end',   ()    => resolve(Buffer.concat(chunks)));
    doc.on('error', err   => reject(err));

    // ── Header ──
    doc.fontSize(9).fillColor('#888888')
       .text('FINLIFE — Digital Legacy Vault', { align: 'right' });
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#888888')
       .text(`Generated: ${new Date().toLocaleString('en-IN')}`, { align: 'right' });
    doc.moveDown(0.5);

    // ── Title ──
    doc.fontSize(16).fillColor('#1e293b').font('Helvetica-Bold')
       .text(template.title, { align: 'center' });
    doc.moveDown(0.3);

    // ── Stamp paper note ──
    doc.fontSize(9).fillColor('#dc2626').font('Helvetica')
       .text(`⚠️  ${template.stamp_paper}`, { align: 'center' });
    doc.moveDown(0.5);

    // ── Divider ──
    doc.moveTo(60, doc.y).lineTo(535, doc.y).strokeColor('#e2e8f0').lineWidth(1).stroke();
    doc.moveDown(0.5);

    // ── Body ──
    doc.fontSize(10).fillColor('#1e293b').font('Helvetica')
       .text(template.build(data), { lineGap: 4 });

    // ── Footer ──
    doc.moveDown(1);
    doc.moveTo(60, doc.y).lineTo(535, doc.y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    doc.moveDown(0.3);
    doc.fontSize(8).fillColor('#94a3b8')
       .text('This document was generated by FINLIFE Legacy Vault. It is a template — please review with a legal professional before submission.', { align: 'center' });

    doc.end();
  });
};

exports.TEMPLATES      = TEMPLATES;
exports.getTemplateList = () => Object.entries(TEMPLATES).map(([key, t]) => ({
  key,
  title:       t.title,
  description: t.description,
  stamp_paper: t.stamp_paper,
}));
