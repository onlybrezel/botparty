import { createServer, type AddressInfo } from 'node:net';
import nodemailer from 'nodemailer';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { isRefusedForGood, MailService } from './mail.service';

function config(values: Record<string, string> = {}) {
  return {
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  };
}

function createMailService(configuration: ReturnType<typeof config>): MailService {
  return new MailService(configuration, { add: jest.fn() });
}

describe('MailService', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('fails clearly without SMTP and never logs verification or reset tokens', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = createMailService(config({ APP_URL: 'https://botparty.test' }));

    await expect(
      service.sendEmailVerification('user@example.com', 'verification-secret'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      service.sendPasswordResetEmail('user@example.com', 'reset-secret'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(log.mock.calls.flat().join(' ')).not.toContain('verification-secret');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('reset-secret');
  });

  it('verifies the configured SMTP transport during production startup', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const verify = jest.spyOn(transport, 'verify').mockResolvedValue(true);
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
    const service = createMailService(config({
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_FROM: 'BotParty <no-reply@example.com>',
      }));

    service.onModuleInit();
    await new Promise(setImmediate);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(service.isAvailable()).toBe(true);
  });

  it('does not wait for a mail server that never answers', () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    jest.spyOn(transport, 'verify').mockReturnValue(new Promise(() => undefined));
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
    const service = createMailService(config({ NODE_ENV: 'production', SMTP_HOST: 'smtp.example.com' }));

    expect(service.onModuleInit()).toBeUndefined();
    expect(service.isAvailable()).toBe(false);
  });

  it('keeps the API running when production SMTP is temporarily unreachable', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    jest.spyOn(transport, 'verify').mockRejectedValue(new Error('connection refused'));
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
    const service = createMailService(config({
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
      }));

    service.onModuleInit();
    await new Promise(setImmediate);
    expect(service.isEnabled()).toBe(true);
    expect(service.isAvailable()).toBe(false);
  });

  it('tracks SMTP recovery and later delivery failures', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    jest.spyOn(transport, 'verify').mockRejectedValue(new Error('connection refused'));
    jest.spyOn(transport, 'sendMail')
      .mockImplementationOnce(async () => ({
        messageId: 'one',
        envelope: { from: 'sender@example.com', to: ['user@example.com'] },
        accepted: ['user@example.com'],
        rejected: [],
        pending: [],
        response: 'queued',
        message: 'queued',
      }))
      .mockImplementationOnce(async () => { throw new Error('timeout'); });
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue(transport);
    const service = createMailService(config({ NODE_ENV: 'production', SMTP_HOST: 'smtp.example.com' }));

    service.onModuleInit();
    await new Promise(setImmediate);
    await service.sendRaw('user@example.com', 'Subject', '<p>Body</p>', 'Body');
    expect(service.isAvailable()).toBe(true);
    await expect(service.sendRaw('user@example.com', 'Subject', '<p>Body</p>', 'Body')).rejects.toThrow('timeout');
    expect(service.isAvailable()).toBe(false);
  });

  it.each([
    ['RCPT TO', '550 User unknown', true, true],
    ['RCPT TO', '451 Try again later', true, false],
    ['DATA', '554 Refused', true, true],
    ['MAIL FROM', '550 Sender not allowed', false, false],
  ])('knows whether %s: %s is about this mail or the mail server', async (command, answer, available, forGood) => {
    const server = createServer((socket) => {
      socket.write('220 test\r\n');
      socket.on('data', (data) => {
        const line = data.toString();
        socket.write(line.startsWith(command) ? `${answer}\r\n` : line.startsWith('DATA') ? '354 go\r\n' : '250 ok\r\n');
      });
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const service = createMailService(config({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port) }));

    const error = await service.sendRaw('gone@example.com', 'Subject', '', 'Body').catch((reason: unknown) => reason);
    server.close();

    expect(error).toBeInstanceOf(Error);
    expect(service.isAvailable()).toBe(available);
    expect(isRefusedForGood(error)).toBe(forGood);
  });
});
