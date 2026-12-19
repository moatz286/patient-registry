import {
  isTechnicianDemoLogin,
  isTechnicianDemoPhone,
} from './technician-demo-login';

const env = (o: Record<string, string>): NodeJS.ProcessEnv => o;
const ON = {
  NODE_ENV: 'staging',
  TECHNICIAN_DEMO_PHONE: '249905924389',
  TECHNICIAN_DEMO_OTP: '123456',
};

describe('technician demo login', () => {
  it('accepts the demo phone with the fixed code', () => {
    expect(isTechnicianDemoLogin('249905924389', '123456', env(ON))).toBe(true);
    expect(isTechnicianDemoPhone('249905924389', env(ON))).toBe(true);
  });

  it('rejects a wrong code, a different phone, or a different length', () => {
    expect(isTechnicianDemoLogin('249905924389', '654321', env(ON))).toBe(
      false,
    );
    expect(isTechnicianDemoLogin('249912345678', '123456', env(ON))).toBe(
      false,
    );
    expect(isTechnicianDemoLogin('249905924389', '1234567', env(ON))).toBe(
      false,
    );
    expect(isTechnicianDemoLogin('249905924389', '', env(ON))).toBe(false);
  });

  it('is off unless both variables are set', () => {
    expect(
      isTechnicianDemoLogin(
        '249905924389',
        '123456',
        env({ NODE_ENV: 'staging' }),
      ),
    ).toBe(false);
    expect(
      isTechnicianDemoLogin(
        '249905924389',
        '123456',
        env({ ...ON, TECHNICIAN_DEMO_OTP: '' }),
      ),
    ).toBe(false);
    expect(
      isTechnicianDemoPhone(
        '',
        env({
          NODE_ENV: 'staging',
          TECHNICIAN_DEMO_PHONE: '',
          TECHNICIAN_DEMO_OTP: '',
        }),
      ),
    ).toBe(false);
  });

  it('is always off in production', () => {
    expect(
      isTechnicianDemoLogin(
        '249905924389',
        '123456',
        env({ ...ON, NODE_ENV: 'production' }),
      ),
    ).toBe(false);
  });
});
