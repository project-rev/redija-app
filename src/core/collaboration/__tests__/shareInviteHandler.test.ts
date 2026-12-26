import { describe, expect, it, vi } from 'vitest';
import { buildShareInviteEmail, createShareInviteHandler } from '../../../../api/share-invite';

describe('Vercel Serverless Function: /api/share-invite', () => {
  it('gera e-mail HTML limpo com botão Abrir trabalho no RedijaApp e escapa HTML', () => {
    const { subject, html, text } = buildShareInviteEmail({
      toEmail: 'colega@universidade.edu.br',
      projectName: 'TCC <ABNT> & "Normas"',
      openUrl: 'https://app.redija.com.br/abrir?file=file_123',
      role: 'reader',
      inviterName: 'Vinícius',
      inviterEmail: 'vini@gmail.com',
    });

    expect(subject).toContain('Vinícius');
    expect(html).toContain('Abrir trabalho no RedijaApp');
    expect(html).toContain('Somente leitura');
    expect(html).toContain('TCC &lt;ABNT&gt; &amp; &quot;Normas&quot;');
    expect(html).not.toContain('<ABNT>');
    expect(text).toContain('https://app.redija.com.br/abrir?file=file_123');
  });

  it('rejeita requisições sem header Authorization Bearer (401)', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'msg_1' });
    const handler = createShareInviteHandler(() => ({ send: sendMock }), {
      verifyDriveAccess: vi.fn().mockResolvedValue({ allowed: true, status: 200 }),
    });

    const res = (await handler({
      method: 'POST',
      json: async () => ({
        toEmail: 'colega@ucsal.edu.br',
        projectName: 'Meu Trabalho',
        openUrl: 'https://app.redija.com.br/abrir?file=1rSz4jmHqIOPb07kY5X',
        role: 'writer',
      }),
    })) as Response;

    expect(res.status).toBe(401);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('rejeita URLs fora dos domínios autorizados e subdomínios arbitrários *.vercel.app', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'msg_1' });
    const handler = createShareInviteHandler(() => ({ send: sendMock }), {
      verifyDriveAccess: vi.fn().mockResolvedValue({ allowed: true, status: 200 }),
    });

    for (const openUrl of [
      'https://evil.example.com/abrir?file=123456',
      'https://google-drive-auth-redija.vercel.app/abrir?file=123456',
    ]) {
      const res = (await handler({
        method: 'POST',
        headers: { authorization: 'Bearer valid_token_123' },
        json: async () => ({
          toEmail: 'alvo@example.com',
          projectName: 'Phishing',
          openUrl,
          role: 'writer',
        }),
      })) as Response;

      expect(res.status).toBe(400);
    }
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('rejeita convite quando usuário não tem permissão canShare no Google Drive (403)', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'msg_1' });
    const verifyDriveAccess = vi.fn().mockResolvedValue({
      allowed: false,
      status: 403,
      error: 'Sem permissão.',
    });
    const handler = createShareInviteHandler(() => ({ send: sendMock }), { verifyDriveAccess });

    const res = (await handler({
      method: 'POST',
      headers: { authorization: 'Bearer reader_token_123' },
      json: async () => ({
        toEmail: 'colega@ucsal.edu.br',
        projectName: 'Meu Trabalho',
        openUrl: 'https://app.redija.com.br/abrir?file=1rSz4jmHqIOPb07kY5X',
        role: 'writer',
      }),
    })) as Response;

    expect(res.status).toBe(403);
    expect(verifyDriveAccess).toHaveBeenCalledWith('1rSz4jmHqIOPb07kY5X', 'reader_token_123');
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('aplica limite de taxa por usuário/IP (429)', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'resend_ok' });
    const handler = createShareInviteHandler(() => ({ send: sendMock }), {
      verifyDriveAccess: vi.fn().mockResolvedValue({ allowed: true, status: 200 }),
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });

    const makeReq = () => ({
      method: 'POST',
      headers: { authorization: 'Bearer token_rl_test', 'x-forwarded-for': '203.0.113.10' },
      json: async () => ({
        toEmail: 'colega@ucsal.edu.br',
        projectName: 'Meu Trabalho',
        openUrl: 'https://redija-app-git-dev.vercel.app/abrir?file=1rSz4jmHqIOPb07kY5X',
        role: 'writer',
      }),
    });

    expect(((await handler(makeReq())) as Response).status).toBe(200);
    expect(((await handler(makeReq())) as Response).status).toBe(200);
    expect(((await handler(makeReq())) as Response).status).toBe(429);
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it('envia e-mail de convite via provider quando autenticação, permissão e domínio são válidos', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'resend_ok_1' });
    const verifyDriveAccess = vi.fn().mockResolvedValue({ allowed: true, status: 200 });
    const handler = createShareInviteHandler(() => ({ send: sendMock }), { verifyDriveAccess });

    const res = (await handler({
      method: 'POST',
      headers: { authorization: 'Bearer valid_google_token' },
      json: async () => ({
        toEmail: 'colega@ucsal.edu.br',
        projectName: 'Meu Trabalho Acadêmico ABNT',
        openUrl: 'https://dev.redija.com.br/abrir?file=1rSz4jmHqIOPb07kY5X',
        role: 'writer',
        inviterName: 'Vinícius Candeias',
        inviterEmail: 'vinicandeias@gmail.com',
      }),
    })) as Response;

    expect(res.status).toBe(200);
    expect(verifyDriveAccess).toHaveBeenCalledWith('1rSz4jmHqIOPb07kY5X', 'valid_google_token');
    expect(sendMock).toHaveBeenCalledTimes(1);
    const call = sendMock.mock.calls[0][0] as { to: string; replyTo?: string; html: string };
    expect(call.to).toBe('colega@ucsal.edu.br');
    expect(call.replyTo).toBe('vinicandeias@gmail.com');
    expect(call.html).toContain('https://dev.redija.com.br/abrir?file=1rSz4jmHqIOPb07kY5X');
  });
});
