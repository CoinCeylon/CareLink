// Cardano Aiken eUTXO Validator
// Stores ONLY numeric disease tallies, clinic test-kit inventory counts, available tests,
// and aggregate issuance/verification counters — ZERO patient names, raw NICs, or patient links.
// Compatible with 1AM Wallet (CIP-30 window.cardano['1am']) on Cardano Preprod / Preview / Mainnet.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}

pub type DiseaseCounts {
  hiv_1_2: Int,
  syphilis: Int,
  gonorrhea: Int,
  chlamydia: Int,
  hepatitis_b: Int,
  hepatitis_c: Int,
}

pub type Totals {
  certificates_issued: Int,
  proofs_verified: Int,
}

pub type ClinicTelemetryDatum {
  clinic_id: ByteArray,
  clinic_operator_vkh: VerificationKeyHash,
  updated_at: Int,
  available_tests: List<ByteArray>,
  test_kit_counts: DiseaseCounts,
  positive_counts_by_disease: DiseaseCounts,
  totals: Totals,
}

pub type TelemetryRedeemer {
  UpdateCatalogAndKits
  RecordCertificateIssued { is_positive: Bool }
  RecordProofVerified
}

fn non_negative_counts(c: DiseaseCounts) -> Bool {
  c.hiv_1_2 >= 0 && c.syphilis >= 0 && c.gonorrhea >= 0 && c.chlamydia >= 0 && c.hepatitis_b >= 0 && c.hepatitis_c >= 0
}

fn monotonic_positive_counts(old: DiseaseCounts, new: DiseaseCounts) -> Bool {
  new.hiv_1_2 >= old.hiv_1_2 && new.syphilis >= old.syphilis && new.gonorrhea >= old.gonorrhea && new.chlamydia >= old.chlamydia && new.hepatitis_b >= old.hepatitis_b && new.hepatitis_c >= old.hepatitis_c
}

validator clinic_telemetry {
  spend(
    datum_opt: Option<ClinicTelemetryDatum>,
    redeemer: TelemetryRedeemer,
    _own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(old_datum) = datum_opt

    // Require clinic operator signature (signed via 1AM CIP-30 wallet)
    let signed_by_operator =
      list.has(tx.extra_signatories, old_datum.clinic_operator_vkh)

    // Locate continuing output with inline ClinicTelemetryDatum
    expect Some(continuing_output) =
      list.find(
        tx.outputs,
        fn(o: Output) {
          when o.datum is {
            InlineDatum(raw) -> {
              expect d: ClinicTelemetryDatum = raw
              d.clinic_id == old_datum.clinic_id
            }
            _ -> False
          }
        },
      )

    expect InlineDatum(raw_new) = continuing_output.datum
    expect new_datum: ClinicTelemetryDatum = raw_new

    let invariants_ok =
      new_datum.clinic_id == old_datum.clinic_id && new_datum.clinic_operator_vkh == old_datum.clinic_operator_vkh && new_datum.updated_at >= old_datum.updated_at && non_negative_counts(
        new_datum.test_kit_counts,
      ) && monotonic_positive_counts(
        old_datum.positive_counts_by_disease,
        new_datum.positive_counts_by_disease,
      )

    when redeemer is {
      UpdateCatalogAndKits ->
        signed_by_operator && invariants_ok && new_datum.totals == old_datum.totals

      RecordCertificateIssued { is_positive } -> {
        let issued_ok =
          new_datum.totals.certificates_issued == old_datum.totals.certificates_issued + 1
        let positive_delta_ok =
          if is_positive {
            (new_datum.positive_counts_by_disease.hiv_1_2 + new_datum.positive_counts_by_disease.syphilis + new_datum.positive_counts_by_disease.gonorrhea + new_datum.positive_counts_by_disease.chlamydia + new_datum.positive_counts_by_disease.hepatitis_b + new_datum.positive_counts_by_disease.hepatitis_c) == (old_datum.positive_counts_by_disease.hiv_1_2 + old_datum.positive_counts_by_disease.syphilis + old_datum.positive_counts_by_disease.gonorrhea + old_datum.positive_counts_by_disease.chlamydia + old_datum.positive_counts_by_disease.hepatitis_b + old_datum.positive_counts_by_disease.hepatitis_c) + 1
          } else {
            new_datum.positive_counts_by_disease == old_datum.positive_counts_by_disease
          }
        signed_by_operator && invariants_ok && issued_ok && positive_delta_ok
      }

      RecordProofVerified ->
        invariants_ok && new_datum.totals.proofs_verified == old_datum.totals.proofs_verified + 1 && new_datum.totals.certificates_issued == old_datum.totals.certificates_issued
    }
  }
}
