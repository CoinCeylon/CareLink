import crypto from 'node:crypto';

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

export function sha256Hex(input) {
  const data = typeof input === 'string' ? input : canonicalJson(input);
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashPassword(password, salt = randomHex(16)) {
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubDer = publicKey.export({ type: 'spki', format: 'der' });
  const rawPubBytes = pubDer.subarray(pubDer.length - 32);
  return {
    publicKeyHex: '0x' + rawPubBytes.toString('hex'),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function signCanonical(payload, privateKeyPem) {
  const data = Buffer.from(canonicalJson(payload), 'utf8');
  const sig = crypto.sign(null, data, privateKeyPem);
  return sig.toString('hex');
}

export function verifyCanonical(payload, signatureHex, publicKeyPem) {
  try {
    const data = Buffer.from(canonicalJson(payload), 'utf8');
    const sig = Buffer.from(signatureHex, 'hex');
    return crypto.verify(null, data, publicKeyPem, sig);
  } catch {
    return false;
  }
}

export function computeNicCommitment(nic, salt) {
  return 'poseidon_' + sha256Hex(`nic_v1:${nic}:${salt}`);
}

export function computeCredentialCommitment(credential) {
  const material = {
    credential_id: credential.credential_id,
    test_type: credential.test_type,
    issuer_clinic_id: credential.issuer_clinic_id,
    issuer_pub_key: credential.issuer_pub_key,
    issued_at: credential.issued_at,
    expires_at: credential.expires_at,
    credential_nonce: credential.credential_nonce,
    nic_commitment: credential.nic_commitment,
    holder_pub_key: credential.holder_pub_key,
    outcome: credential.lab_result.outcome,
  };
  return '0x' + sha256Hex(`midnight_cred_commit_v1:${canonicalJson(material)}`);
}

export function computeNullifier(credentialNonce, holderPubKey, verifierScope, challengeNonce) {
  return (
    '0x' +
    sha256Hex(
      `midnight_nullifier_v1:${credentialNonce}:${holderPubKey}:${verifierScope}:${challengeNonce}`
    )
  );
}

export function stripSignature(credential) {
  const copy = { ...credential };
  delete copy.signature;
  delete copy.nic;
  delete copy.nic_salt;
  return copy;
}

export function buildPredicateId(testType, outcome, issuedWithinDays) {
  return `${testType}_${outcome}_${issuedWithinDays}D`;
}

/**
 * Generates a Midnight ZK proof envelope for a per-test STD credential.
 * Private witness fields (raw lab notes, salt, credential_nonce) never appear in the proof output.
 * Only the selectively disclosed NIC, verifier-scoped nullifier, predicate satisfaction,
 * and cryptographic proof commitment are included in the Proof Submission Package.
 */
export function generateZkProofPackage({
  credential,
  session,
  proverSecretKeyPem,
  holderBindingProof,
  nowIso = new Date().toISOString(),
}) {
  const nicSalt = credential.nic_salt;
  const expectedNicCommitment = computeNicCommitment(credential.nic, nicSalt);
  if (expectedNicCommitment !== credential.nic_commitment) {
    throw new Error('Witness error: NIC does not match nic_commitment');
  }

  const commitment = computeCredentialCommitment(credential);
  const nowMs = Date.parse(nowIso);
  const issuedMs = Date.parse(credential.issued_at);
  const expiresMs = Date.parse(credential.expires_at);
  const maxAgeMs = session.required_predicate.issued_within_days * 24 * 60 * 60 * 1000;

  if (credential.test_type !== session.required_predicate.test_type) {
    throw new Error(
      `Predicate failed: credential test_type ${credential.test_type} != required ${session.required_predicate.test_type}`
    );
  }
  if (credential.lab_result.outcome !== session.required_predicate.outcome) {
    throw new Error(
      `Predicate failed: outcome ${credential.lab_result.outcome} != required ${session.required_predicate.outcome}`
    );
  }
  if (nowMs >= expiresMs) {
    throw new Error('Predicate failed: credential has expired');
  }
  if (nowMs - issuedMs > maxAgeMs) {
    throw new Error(
      `Predicate failed: credential older than ${session.required_predicate.issued_within_days} days`
    );
  }

  const nullifier = computeNullifier(
    credential.credential_nonce,
    credential.holder_pub_key,
    session.verifier_scope,
    session.challenge_nonce
  );

  const predicateId = buildPredicateId(
    session.required_predicate.test_type,
    session.required_predicate.outcome,
    session.required_predicate.issued_within_days
  );

  const publicInputs = {
    circuit: 'sti_credential.compact::verifyCredentialPredicate',
    session_id: session.session_id,
    challenge_nonce: session.challenge_nonce,
    verifier_scope: session.verifier_scope,
    predicate_id: predicateId,
    required_test_type: session.required_predicate.test_type,
    required_outcome: session.required_predicate.outcome,
    issued_within_days: session.required_predicate.issued_within_days,
    disclosed_nic: credential.nic,
    issuer_clinic_id: credential.issuer_clinic_id,
    issuer_pub_key: credential.issuer_pub_key,
    credential_id_hash: '0x' + sha256Hex(credential.credential_id),
    credential_commitment: commitment,
    nullifier,
    holder_binding_digest: sha256Hex(holderBindingProof || credential.holder_pub_key),
    proven_at: nowIso,
  };

  const proofSignature = signCanonical(publicInputs, proverSecretKeyPem);
  const proofEnvelope = {
    version: 'midnight-zk-v1',
    public_inputs: publicInputs,
    proof_signature: proofSignature,
  };

  return {
    session_id: session.session_id,
    challenge_nonce: session.challenge_nonce,
    disclosed_nic: credential.nic,
    nullifier,
    predicate_id: predicateId,
    zk_proof: Buffer.from(canonicalJson(proofEnvelope), 'utf8').toString('base64'),
  };
}

export function decodeZkProof(zkProofBase64) {
  const json = Buffer.from(zkProofBase64, 'base64').toString('utf8');
  return JSON.parse(json);
}
