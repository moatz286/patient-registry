export const OTP_SENDER = Symbol('OTP_SENDER');

export interface OtpSender {
  /** `phone` is the plaintext, decrypted-just-in-time phone-on-file. Implementations must never log it. */
  send(phone: string, code: string): Promise<void>;
}
