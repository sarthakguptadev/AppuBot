export class SignalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Malformed bytes, wrong version, bad MAC or bad padding. */
export class InvalidMessageError extends SignalError {}

/** A message key that was already used, or a counter behind the chain with no stored key. */
export class DuplicateMessageError extends SignalError {}

/** No usable session or sender key for the address. */
export class NoSessionError extends SignalError {}

/** A bad signature, a wrong key encoding or a missing prekey. */
export class InvalidKeyError extends SignalError {}

/** A peer identity changed and the identity policy refused it. */
export class UntrustedIdentityError extends SignalError {}
