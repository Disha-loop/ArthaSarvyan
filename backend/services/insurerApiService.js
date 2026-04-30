'use strict';
/**
 * FINLIFE — Insurer API Abstraction Layer
 *
 * Provides a unified interface to fetch policies from any insurer.
 * Uses mock responses when real APIs are unavailable.
 * Designed for IRDA-compatible structure.
 *
 * Real integration points:
 *  - IRDA Bima Central (when available)
 *  - Account Aggregator (AA) framework
 *  - Individual insurer APIs
 */

const db = require('../config/db');

// ─── Mock policy data per provider ───────────────────────────────────────────
// In production: replace fetchFromProvider() with real HTTP calls
const MOCK_POLICIES = {
  LIC: [
    {
      provider_policy_id: 'LIC-123456789',
      policy_name:        'LIC Jeevan Anand',
      insurance_type:     'life',
      policy_number:      '123456789',
      premium_amount:     24000,
      premium_frequency:  'yearly',
      sum_assured:        1000000,
      start_date:         '2020-04-01',
      end_date:           '2040-04-01',
      nominee_name:       null,
      coverage_details:   'Endowment plan with bonus. Death benefit: Sum Assured + Bonus. Maturity benefit: Sum Assured + Bonus.',
    },
  ],
  HDFC_LIFE: [
    {
      provider_policy_id: 'HDFC-987654321',
      policy_name:        'HDFC Life Click 2 Protect',
      insurance_type:     'term',
      policy_number:      '987654321',
      premium_amount:     12000,
      premium_frequency:  'yearly',
      sum_assured:        10000000,
      start_date:         '2022-06-15',
      end_date:           '2052-06-15',
      nominee_name:       null,
      coverage_details:   'Pure term plan. Death benefit: Sum Assured. No maturity benefit. Critical illness rider available.',
    },
  ],
  STAR_HEALTH: [
    {
      provider_policy_id: 'STAR-456789123',
      policy_name:        'Star Comprehensive Insurance Policy',
      insurance_type:     'health',
      policy_number:      '456789123',
      premium_amount:     18000,
      premium_frequency:  'yearly',
      sum_assured:        500000,
      start_date:         '2024-01-01',
      end_date:           '2025-01-01',
      nominee_name:       null,
      coverage_details:   'Covers hospitalization, day care, pre/post hospitalization. Waiting period: 30 days general, 2 years pre-existing.',
    },
  ],
  BAJAJ_ALLIANZ: [
    {
      provider_policy_id: 'BAJAJ-789123456',
      policy_name:        'Bajaj Allianz Motor Insurance',
      insurance_type:     'vehicle',
      policy_number:      '789123456',
      premium_amount:     8500,
      premium_frequency:  'yearly',
      sum_assured:        800000,
      start_date:         '2024-03-01',
      end_date:           '2025-03-01',
      nominee_name:       null,
      coverage_details:   'Comprehensive motor insurance. Own damage + third party liability. Zero depreciation add-on.',
    },
  ],
};

// ─── Retry helper ─────────────────────────────────────────────────────────────
const withRetry = async (fn, maxRetries = 3, delayMs = 500) => {
  let lastErr;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, delayMs * attempt));
      }
    }
  }
  throw lastErr;
};

// ─── Fetch from a single provider ────────────────────────────────────────────
/**
 * In production: make HTTP call to provider.api_endpoint with auth.
 * Currently returns mock data.
 */
const fetchFromProvider = async (provider, identifier) => {
  // Simulate network latency
  await new Promise(r => setTimeout(r, 50 + Math.random() * 100));

  // Simulate occasional failures for retry testing
  if (Math.random() < 0.05) throw new Error(`${provider.provider_code}: Simulated network timeout`);

  const mockPolicies = MOCK_POLICIES[provider.provider_code] || [];

  // In production, this would be:
  // const response = await axios.post(provider.api_endpoint, {
  //   identifier_type: 'PAN',
  //   identifier_value: identifier,
  //   api_key: process.env[provider.api_key_env],
  // }, { timeout: 10000 });
  // return response.data.policies;

  return mockPolicies;
};

// ─── Main sync function ───────────────────────────────────────────────────────
/**
 * Sync policies for a user from all active providers.
 * Upserts into insurance_policies table.
 *
 * @param {number} userId
 * @param {string} identifier  — PAN / phone / policy number
 * @param {string[]} [providerCodes]  — optional filter; syncs all if omitted
 */
const syncPolicies = async (userId, identifier, providerCodes = null) => {
  // Get active providers
  let query = 'SELECT * FROM insurance_providers WHERE is_active = 1';
  const params = [];
  if (providerCodes && providerCodes.length) {
    query += ` AND provider_code IN (${providerCodes.map(() => '?').join(',')})`;
    params.push(...providerCodes);
  }
  const [providers] = await db.query(query, params);

  const results = {
    synced:   [],
    skipped:  [],
    failed:   [],
    total_new: 0,
    total_updated: 0,
  };

  for (const provider of providers) {
    try {
      const policies = await withRetry(() => fetchFromProvider(provider, identifier));

      for (const pol of policies) {
        // Check if already exists by provider_policy_id
        const [existing] = await db.query(
          'SELECT id FROM insurance_policies WHERE user_id=? AND provider_policy_id=?',
          [userId, pol.provider_policy_id]
        );

        if (existing.length) {
          // Update existing
          await db.query(
            `UPDATE insurance_policies SET
               premium_amount=?, sum_assured=?, end_date=?,
               synced_from_provider=1, updated_at=NOW()
             WHERE id=?`,
            [pol.premium_amount, pol.sum_assured, pol.end_date, existing[0].id]
          );
          results.total_updated++;
          results.synced.push({ provider: provider.provider_code, policy: pol.policy_name, action: 'updated' });
        } else {
          // Insert new
          await db.query(
            `INSERT INTO insurance_policies
               (user_id, policy_name, insurance_type, provider_name, policy_number,
                premium_amount, premium_frequency, sum_assured, start_date, end_date,
                coverage_details, synced_from_provider, provider_policy_id, is_active)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,1)`,
            [userId, pol.policy_name, pol.insurance_type, provider.provider_name,
             pol.policy_number, pol.premium_amount, pol.premium_frequency,
             pol.sum_assured, pol.start_date, pol.end_date,
             pol.coverage_details, pol.provider_policy_id]
          );
          results.total_new++;
          results.synced.push({ provider: provider.provider_code, policy: pol.policy_name, action: 'created' });
        }
      }
    } catch (err) {
      results.failed.push({ provider: provider.provider_code, error: err.message });
    }
  }

  return results;
};

// ─── Required documents per claim type ───────────────────────────────────────
const REQUIRED_DOCS = {
  health: [
    { doc_type: 'hospital_bill',        doc_label: 'Original Hospital Bill',              is_required: true  },
    { doc_type: 'discharge_summary',    doc_label: 'Discharge Summary',                   is_required: true  },
    { doc_type: 'prescription',         doc_label: 'Doctor Prescription',                 is_required: true  },
    { doc_type: 'lab_reports',          doc_label: 'Lab / Diagnostic Reports',            is_required: false },
    { doc_type: 'id_proof',             doc_label: 'ID Proof (Aadhaar / PAN)',             is_required: true  },
    { doc_type: 'policy_copy',          doc_label: 'Insurance Policy Copy',               is_required: true  },
    { doc_type: 'claim_form',           doc_label: 'Duly Filled Claim Form',              is_required: true  },
  ],
  life: [
    { doc_type: 'death_certificate',    doc_label: 'Original Death Certificate',          is_required: true  },
    { doc_type: 'policy_copy',          doc_label: 'Original Policy Document',            is_required: true  },
    { doc_type: 'nominee_id',           doc_label: 'Nominee ID Proof (Aadhaar / PAN)',    is_required: true  },
    { doc_type: 'nominee_bank',         doc_label: 'Nominee Bank Account Details',        is_required: true  },
    { doc_type: 'medical_certificate',  doc_label: 'Medical Certificate (if applicable)', is_required: false },
    { doc_type: 'fir_copy',             doc_label: 'FIR Copy (for accidental death)',     is_required: false },
    { doc_type: 'claim_form',           doc_label: 'Duly Filled Claim Form',              is_required: true  },
  ],
  vehicle: [
    { doc_type: 'fir_copy',             doc_label: 'FIR Copy',                            is_required: true  },
    { doc_type: 'rc_copy',              doc_label: 'Vehicle RC Copy',                     is_required: true  },
    { doc_type: 'driving_licence',      doc_label: 'Driving Licence',                     is_required: true  },
    { doc_type: 'repair_estimate',      doc_label: 'Repair Estimate from Garage',         is_required: true  },
    { doc_type: 'policy_copy',          doc_label: 'Insurance Policy Copy',               is_required: true  },
    { doc_type: 'photos',               doc_label: 'Accident / Damage Photos',            is_required: false },
    { doc_type: 'claim_form',           doc_label: 'Duly Filled Claim Form',              is_required: true  },
  ],
  home: [
    { doc_type: 'fir_copy',             doc_label: 'FIR Copy (for theft/fire)',           is_required: false },
    { doc_type: 'fire_brigade_report',  doc_label: 'Fire Brigade Report (if fire)',       is_required: false },
    { doc_type: 'repair_estimate',      doc_label: 'Repair / Replacement Estimate',       is_required: true  },
    { doc_type: 'ownership_proof',      doc_label: 'Property Ownership Proof',            is_required: true  },
    { doc_type: 'policy_copy',          doc_label: 'Insurance Policy Copy',               is_required: true  },
    { doc_type: 'photos',               doc_label: 'Damage Photos',                       is_required: false },
    { doc_type: 'claim_form',           doc_label: 'Duly Filled Claim Form',              is_required: true  },
  ],
  travel: [
    { doc_type: 'passport_copy',        doc_label: 'Passport Copy',                       is_required: true  },
    { doc_type: 'ticket_copy',          doc_label: 'Air / Train Ticket Copy',             is_required: true  },
    { doc_type: 'cancellation_proof',   doc_label: 'Cancellation / Delay Proof',          is_required: false },
    { doc_type: 'medical_bills',        doc_label: 'Medical Bills (if medical claim)',    is_required: false },
    { doc_type: 'policy_copy',          doc_label: 'Insurance Policy Copy',               is_required: true  },
    { doc_type: 'claim_form',           doc_label: 'Duly Filled Claim Form',              is_required: true  },
  ],
  other: [
    { doc_type: 'supporting_doc',       doc_label: 'Supporting Document',                 is_required: true  },
    { doc_type: 'policy_copy',          doc_label: 'Insurance Policy Copy',               is_required: true  },
    { doc_type: 'claim_form',           doc_label: 'Duly Filled Claim Form',              is_required: true  },
  ],
};

const getRequiredDocs = (claimType) => REQUIRED_DOCS[claimType] || REQUIRED_DOCS.other;

module.exports = { syncPolicies, getRequiredDocs, withRetry };
