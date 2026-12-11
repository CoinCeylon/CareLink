import type * as __compactRuntime from '@midnight-ntwrk/compact-runtime';

export enum ClinicStatus { UNKNOWN = 0, ACTIVE = 1, SUSPENDED = 2, REVOKED = 3 }

export type Witnesses<PS> = {
  local_credential_id(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_test_type_hash(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_outcome_hash(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_issuer_pub_key(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_issued_at(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, bigint];
  local_expires_at(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, bigint];
  local_credential_nonce(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_nic_bytes(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_nic_salt(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_holder_secret(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
  local_authority_secret(context: __compactRuntime.WitnessContext<Ledger, PS>): [PS, Uint8Array];
}

export type ImpureCircuits<PS> = {
  setClinicStatus(context: __compactRuntime.CircuitContext<PS>,
                  issuerPubKey_0: Uint8Array,
                  newStatus_0: ClinicStatus): Promise<__compactRuntime.CircuitResults<PS, []>>;
  anchorCredentialCommitment(context: __compactRuntime.CircuitContext<PS>,
                             issuerPubKey_0: Uint8Array,
                             credentialCommitment_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, []>>;
  revokeCredential(context: __compactRuntime.CircuitContext<PS>,
                   credentialIdHash_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, []>>;
  verifyCredentialPredicate(context: __compactRuntime.CircuitContext<PS>,
                            requiredTestTypeHash_0: Uint8Array,
                            requiredOutcomeHash_0: Uint8Array,
                            currentTimestamp_0: bigint,
                            maxAgeSeconds_0: bigint,
                            verifierScope_0: Uint8Array,
                            challengeNonce_0: Uint8Array,
                            disclosedNic_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, Uint8Array>>;
}

export type ProvableCircuits<PS> = {
  setClinicStatus(context: __compactRuntime.CircuitContext<PS>,
                  issuerPubKey_0: Uint8Array,
                  newStatus_0: ClinicStatus): Promise<__compactRuntime.CircuitResults<PS, []>>;
  anchorCredentialCommitment(context: __compactRuntime.CircuitContext<PS>,
                             issuerPubKey_0: Uint8Array,
                             credentialCommitment_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, []>>;
  revokeCredential(context: __compactRuntime.CircuitContext<PS>,
                   credentialIdHash_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, []>>;
  verifyCredentialPredicate(context: __compactRuntime.CircuitContext<PS>,
                            requiredTestTypeHash_0: Uint8Array,
                            requiredOutcomeHash_0: Uint8Array,
                            currentTimestamp_0: bigint,
                            maxAgeSeconds_0: bigint,
                            verifierScope_0: Uint8Array,
                            challengeNonce_0: Uint8Array,
                            disclosedNic_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, Uint8Array>>;
}

export type PureCircuits = {
}

export type Circuits<PS> = {
  setClinicStatus(context: __compactRuntime.CircuitContext<PS>,
                  issuerPubKey_0: Uint8Array,
                  newStatus_0: ClinicStatus): Promise<__compactRuntime.CircuitResults<PS, []>>;
  anchorCredentialCommitment(context: __compactRuntime.CircuitContext<PS>,
                             issuerPubKey_0: Uint8Array,
                             credentialCommitment_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, []>>;
  revokeCredential(context: __compactRuntime.CircuitContext<PS>,
                   credentialIdHash_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, []>>;
  verifyCredentialPredicate(context: __compactRuntime.CircuitContext<PS>,
                            requiredTestTypeHash_0: Uint8Array,
                            requiredOutcomeHash_0: Uint8Array,
                            currentTimestamp_0: bigint,
                            maxAgeSeconds_0: bigint,
                            verifierScope_0: Uint8Array,
                            challengeNonce_0: Uint8Array,
                            disclosedNic_0: Uint8Array): Promise<__compactRuntime.CircuitResults<PS, Uint8Array>>;
}

export type Ledger = {
  readonly authorityKey: Uint8Array;
  clinicRegistry: {
    isEmpty(): boolean;
    size(): bigint;
    member(key_0: Uint8Array): boolean;
    lookup(key_0: Uint8Array): ClinicStatus;
    [Symbol.iterator](): Iterator<[Uint8Array, ClinicStatus]>
  };
  credentialCommitments: {
    isEmpty(): boolean;
    size(): bigint;
    member(elem_0: Uint8Array): boolean;
    [Symbol.iterator](): Iterator<Uint8Array>
  };
  revokedCredentials: {
    isEmpty(): boolean;
    size(): bigint;
    member(elem_0: Uint8Array): boolean;
    [Symbol.iterator](): Iterator<Uint8Array>
  };
  spentNullifiers: {
    isEmpty(): boolean;
    size(): bigint;
    member(elem_0: Uint8Array): boolean;
    [Symbol.iterator](): Iterator<Uint8Array>
  };
  readonly totalCommitments: bigint;
  readonly totalVerifications: bigint;
}

export declare class Contract<PS = any, W extends Witnesses<PS> = Witnesses<PS>> {
  witnesses: W;
  circuits: Circuits<PS>;
  impureCircuits: ImpureCircuits<PS>;
  provableCircuits: ProvableCircuits<PS>;
  constructor(witnesses: W);
  initialState(context: __compactRuntime.ConstructorContext<PS>,
               initialAuthority_0: Uint8Array): Promise<__compactRuntime.ConstructorResult<PS>>;
}

export declare function ledger(state: __compactRuntime.StateValue | __compactRuntime.ChargedState): Ledger;
export declare const pureCircuits: PureCircuits;
export declare const expectedVk: Record<string, string>;
export declare const circuitSignatures: __compactRuntime.CircuitSignatures;
export declare const declaredInterfaces: __compactRuntime.DeclaredInterfaces;
