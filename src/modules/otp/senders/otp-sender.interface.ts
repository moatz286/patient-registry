export const OTP_SENDERS = Symbol('OTP_SENDERS');

export type OtpChannel = 'whatsapp' | 'email' | 'sms';

export interface OtpSender {
  /** `destination` is the plaintext, decrypted-just-in-time phone or email
   *  on file. Implementations must never log it. */
  send(destination: string, code: string): Promise<void>;
}

export type OtpSenders = Record<OtpChannel, OtpSender>;
