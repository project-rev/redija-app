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

  it('rejeita URLs fora dos domínios autorizados do RedijaApp (proteção contra abuso)', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'msg_1' });
    const handler = createShareInviteHandler(() => ({ send: sendMock }));

    const res = (await handler({
      method: 'POST',
      json: async () => ({
        toEmail: 'alvo@example.com',
        projectName: 'Phishing',
        openUrl: 'https://evil.example.com/abrir?file=123',
        role: 'writer',
      }),
    })) as Response;

    expect(res.status).toBe(400);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('envia e-mail de convite via provider quando payload e domínio são válidos', async () => {
    const sendMock = vi.fn().mockResolvedValue({ id: 'resend_ok_1' });
    const handler = createShareInviteHandler(() => ({ send: sendMock }));

    const res = (await handler({
      method: 'POST',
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
    expect(sendMock).toHaveBeenCalledTimes(1);
    const call = sendMock.mock.calls[0][0] as { to: string; replyTo?: string; html: string };
    expect(call.to).toBe('colega@ucsal.edu.br');
    expect(call.replyTo).toBe('vinicandeias@gmail.com');
    expect(call.html).toContain('https://dev.redija.com.br/abrir?file=1rSz4jmHqIOPb07kY5X');
  });
});
