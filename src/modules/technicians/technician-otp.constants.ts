export const TECHNICIAN_OTP_CODE_LENGTH = 6;
export const TECHNICIAN_OTP_EXPIRY_MINUTES = 5;
export const TECHNICIAN_OTP_MAX_ATTEMPTS = 5;
export const TECHNICIAN_OTP_REQUEST_COOLDOWN_SECONDS = 60;
export const TECHNICIAN_OTP_LOCKOUT = { maxAttempts: 5, lockoutMinutes: 15 };
export const TECHNICIAN_SESSION_TTL = '12h'; // matches StaffUser's session length, not Patient's shorter one — a technician is a working professional checking for job offers throughout a shift, not an infrequent visitor
