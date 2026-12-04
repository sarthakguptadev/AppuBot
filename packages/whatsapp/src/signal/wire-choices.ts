/**
 * Byte-level choices the protocol notes could not pin down.
 *
 * Every constant here answers one item of open-questions.md (Qn) with the answer the notes rate
 * most likely. A live round-trip with a real WhatsApp device confirms or flips each one; the
 * comment on each constant says which observation settles it. Nothing else in the package
 * hard-codes these values.
 */

/**
 * Q1. The X3DH KDF input starts with 32 bytes of 0xFF before DH1 ‖ DH2 ‖ DH3 [‖ DH4] ([X3DH] §2.2).
 * Confirmed when the first pkmsg from a phone decrypts. If its MAC fails, retry with false.
 */
export const X3DH_FF_PREFIX = true;

/**
 * Q2. HKDF info strings (TextSecure v2 names). Confirmed by the same first pkmsg as Q1:
 * any wrong string breaks the MAC.
 */
export const INFO_X3DH_ROOT = 'WhisperText';
export const INFO_ROOT_RATCHET = 'WhisperRatchet';
export const INFO_MESSAGE_KEYS = 'WhisperMessageKeys';

/**
 * Q3. Order of the 64-byte root-ratchet HKDF output (and of the X3DH output, which uses the same
 * split). 'root-first' per [DR] KDF_RK, [TSV2] and [FROSCH]; the white paper's wording reads as
 * 'chain-first'. Confirmed by decrypting a phone's reply after one full DH step
 * (we send, the phone replies, we decrypt).
 */
export const ROOT_KDF_ORDER: 'root-first' | 'chain-first' = 'root-first';

/**
 * Q4. Protocol version in the high nibble of the version byte, highest supported version in the
 * low nibble, giving 0x33. Confirmed by reading byte 0 of any received msg, pkmsg or skmsg.
 */
export const CIPHERTEXT_VERSION = 3;

/**
 * Q5 (identity order). Identities in front of the MAC input follow the message direction:
 * sender then receiver. The alternative is session roles: initiator then responder.
 * Confirmed when a received message verifies; if not, try 'initiator-first'.
 */
export const MAC_IDENTITY_ORDER: 'sender-first' | 'initiator-first' = 'sender-first';

/**
 * Q5 (identity encoding). Identity keys in the MAC input are the 33-byte 0x05-prefixed form.
 * Confirmed when a received message verifies; if not, try 32.
 */
export const MAC_IDENTITY_LENGTH: 33 | 32 = 33;

/**
 * Q5 (version byte). The MAC covers the version byte followed by the serialised SignalMessage.
 * Confirmed when a received message verifies.
 */
export const MAC_COVERS_VERSION_BYTE = true;

/**
 * Q5 (truncation). HMAC-SHA256 output is truncated to 8 bytes and appended to the message.
 * Confirmed by the length of a received msg minus its protobuf: exactly 8 trailing bytes.
 */
export const MAC_LENGTH = 8;

/**
 * Q6. Public keys inside the Signal protobufs (ratchetKey, baseKey, identityKey) are the 33-byte
 * 0x05-prefixed form. Confirmed by the field lengths in any received msg or pkmsg (33, first byte 5).
 */
export const PROTOBUF_KEYS_PREFIXED = true;

/**
 * Q7. What we put in previousCounter: 'last-index' = (messages sent on the previous chain) − 1,
 * or 0 when none; 'count' = the number of messages. On receive we accept either reading by keeping
 * keys up to and including the received value. Confirmed by sending three messages, getting a
 * reply, and reading previousCounter in the phone's next header after its own run of messages.
 */
export const PREVIOUS_COUNTER_SENT: 'last-index' | 'count' = 'last-index';

/**
 * Q8. Whether the initiator keeps the X3DH chain key as a receiving chain under the responder's
 * signed prekey, so a responder that sends before receiving could be read. The notes rate it
 * unused in the normal flow. Only a black-box differential run would show a peer using it.
 */
export const ACCEPT_X3DH_INITIAL_CHAIN = false;

/**
 * Q9. Sender-key message keys: HKDF info, 48-byte output split, and the HMAC constants of the
 * sender chain step. Confirmed by decrypting one skmsg from a phone in a test group.
 */
export const INFO_SENDER_KEY = 'WhisperGroup';
export const SENDER_KEY_SPLIT: 'iv-first' | 'key-first' = 'iv-first';
export const SENDER_MESSAGE_KEY_SEED = 0x01;
export const SENDER_CHAIN_KEY_SEED = 0x02;

/**
 * Q10 (signature coverage). The sender-key signature covers version byte ‖ serialised
 * SenderKeyMessage and is the trailing 64 bytes. Confirmed by verifying the signature on a
 * phone's skmsg; if it fails, try covering the protobuf alone.
 */
export const SENDER_KEY_SIGNATURE_COVERS_VERSION = true;

/**
 * Q10 (signing key form). The signingKey field of a SenderKeyDistributionMessage is the 33-byte
 * prefixed form. Confirmed by the length of field 4 in a phone's distribution message.
 */
export const SENDER_SIGNING_KEY_PREFIXED = true;

/**
 * Q11. First iteration of a fresh sender key and the bit width of its random key id.
 * Confirmed by the iteration and id in a phone's first distribution message for a new group.
 */
export const SENDER_KEY_INITIAL_ITERATION = 0;
export const SENDER_KEY_ID_BITS = 31;

/**
 * Q12. Signatures are XEd25519 exactly, so verification rejects s ≥ 2^253 ([XEDDSA] §3).
 * Confirmed by verifying signed prekeys from many peers' bundles and logging any rejection;
 * an older Curve25519 signature variant would show up as rejected high s values.
 */
export const XEDDSA_REJECT_HIGH_S = true;

/**
 * Q13. Our own bounds; WhatsApp's are unknown. Generous so a real sender's backlog is not lost.
 * Probed by having the phone send N messages we drop, then delivering the last.
 */
export const MAX_SKIP_PER_CHAIN = 2000;
export const MAX_STORED_MESSAGE_KEYS_PER_CHAIN = 2000;
export const MAX_RECEIVER_CHAINS = 5;
export const MAX_PREVIOUS_SESSIONS = 40;
export const MAX_SENDER_KEY_FORWARD_JUMP = 2000;
export const MAX_SENDER_MESSAGE_KEYS = 2000;
export const MAX_SENDER_KEY_STATES = 5;

/**
 * Q14. Range we draw registration ids from (14-bit, never 0). Confirmed by registering a
 * companion with a value above 255 and exchanging messages.
 */
export const REGISTRATION_ID_MIN = 1;
export const REGISTRATION_ID_MAX = 16380;

/**
 * Q16. What to do when a peer device's identity key changes: 'accept' records the new key and
 * carries on (baileys re-fetches bundles on server identity notifications); 'reject' refuses.
 * A product decision rather than a wire fact.
 */
export const IDENTITY_CHANGE_POLICY: 'accept' | 'reject' = 'accept';
