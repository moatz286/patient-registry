import { SmsOtpSender } from './sms-otp.sender';

describe('SmsOtpSender (BrqSMS)', () => {
  const build = (env: Record<string, string | undefined> = {}) =>
    new SmsOtpSender({ get: (k: string) => env[k] } as any);
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as any;
    delete process.env.BRQSMS_API_TOKEN;
  });

  it('sends nothing when no token is configured', async () => {
    await build().send('249912345678', '123456');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the code to BrqSMS with the Sudarad sender id and the api_token in the body', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'success' }),
    });

    await build({ BRQSMS_API_TOKEN: 'tok' }).send('249912345678', '123456');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://dash.brqsms.com/api/http/sms/send');
    expect(init.headers.Authorization).toBeUndefined();
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      api_token: 'tok',
      recipient: '249912345678',
      sender_id: 'Sudarad',
      type: 'plain',
    });
    expect(body.message).toContain('123456');
  });

  it('never throws on a provider error or a network failure', async () => {
    const sender = build({ BRQSMS_API_TOKEN: 'tok' });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ status: 'error', message: 'Invalid token' }),
    });
    await expect(
      sender.send('249912345678', '123456'),
    ).resolves.toBeUndefined();
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await expect(
      sender.send('249912345678', '123456'),
    ).resolves.toBeUndefined();
  });
});
