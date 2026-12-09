export const STD_TEST_TYPES = [
  'HIV_1_2',
  'SYPHILIS',
  'GONORRHEA',
  'CHLAMYDIA',
  'HEPATITIS_B',
  'HEPATITIS_C',
];

export const TEST_METADATA = {
  HIV_1_2: {
    label: 'HIV 1/2 (4th Gen Ag/Ab)',
    assayCode: 'AG_AB_COMBO_4TH_GEN',
    validityDays: 90,
  },
  SYPHILIS: {
    label: 'Syphilis (Treponemal EIA / RPR)',
    assayCode: 'TP_EIA_RPR_REFLEX',
    validityDays: 90,
  },
  GONORRHEA: {
    label: 'Gonorrhea (NAAT)',
    assayCode: 'NG_NAAT_PCR',
    validityDays: 90,
  },
  CHLAMYDIA: {
    label: 'Chlamydia (NAAT)',
    assayCode: 'CT_NAAT_PCR',
    validityDays: 90,
  },
  HEPATITIS_B: {
    label: 'Hepatitis B (HBsAg)',
    assayCode: 'HBSAG_CLIA',
    validityDays: 180,
  },
  HEPATITIS_C: {
    label: 'Hepatitis C (Anti-HCV)',
    assayCode: 'ANTI_HCV_CLIA',
    validityDays: 180,
  },
};

export const OUTCOMES = ['NON_REACTIVE', 'REACTIVE', 'INDETERMINATE'];
export const CLINIC_STATUSES = ['ACTIVE', 'SUSPENDED', 'REVOKED'];
export const BOOKING_STATUSES = ['BOOKED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
export const LAB_STATUSES = ['PENDING_LAB', 'RESULT_READY', 'CERTIFICATE_ISSUED'];
export const LOW_STOCK_THRESHOLD = 10;

export const PORTS = {
  SERVER: Number(process.env.API_PORT || 4000),
  AUTHORITY: Number(process.env.AUTHORITY_PORT || 3001),
  CLINIC: Number(process.env.CLINIC_PORT || 3002),
  PATIENT: Number(process.env.PATIENT_PORT || 3003),
  VERIFIER: Number(process.env.VERIFIER_PORT || 3004),
  TELEMETRY: Number(process.env.TELEMETRY_PORT || 3005),
};
