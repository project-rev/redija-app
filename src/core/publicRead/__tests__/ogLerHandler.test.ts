import { describe, it, expect, vi } from 'vitest';
import { createOgLerHandler } from '../../../../api/og-ler';
import { buildPublicReadOgHtml } from '../ogTemplateBuilder';

describe('Serverless Open Graph: /api/og-ler (RDJ-08.1 Cenário 4 e RDJ-08.3 Cenário 3)', () => {
  it('gera tags Open Graph com o título do trabalho e a marca do Redija sem baixar o PDF', async () => {
    const fetchMetaSpy = vi.fn(async () => ({
      name: 'TCC Engenharia - Leitura Pública.pdf',
      description:
        'Impacto da Tipografia Automatizada na Produção Científica — Lucas Almeida · Feito com RedijaApp',
      properties: {
        inst: 'USP',
      },
    }));

    const handler = createOgLerHandler(fetchMetaSpy, () => 'AIzaServerTestKey');
    const response = (await handler({
      method: 'GET',
      url: 'https://app.redija.com.br/api/og-ler?id=1AbCdEfGhIjKlMnOpQrStUv',
      headers: { host: 'app.redija.com.br', 'x-forwarded-proto': 'https' },
    })) as Response;

    expect(response.status).toBe(200);
    expect(fetchMetaSpy).toHaveBeenCalledWith('1AbCdEfGhIjKlMnOpQrStUv', 'AIzaServerTestKey');

    const html = await response.text();
    expect(html).toContain(
      'og:title" content="Impacto da Tipografia Automatizada na Produção Científica · RedijaApp"',
    );
    expect(html).toContain('Por Lucas Almeida · USP');
    expect(html).toContain('og:site_name" content="RedijaApp"');
    expect(html).toContain('https://app.redija.com.br/ler/1AbCdEfGhIjKlMnOpQrStUv');
  });

  it('escapa caracteres especiais contra XSS no título e autor', () => {
    const html = buildPublicReadOgHtml({
      fileId: 'file_safe_1',
      title: 'Estudo <script>alert("xss")</script> & "Aspas"',
      author: 'Autor <img onerror=alert(1)>',
      available: true,
    });

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });

  it('retorna 404 seguro quando o ID é inválido e 405 para POST', async () => {
    const handler = createOgLerHandler(
      async () => null,
      () => '',
    );

    const badIdRes = (await handler({
      method: 'GET',
      url: 'https://app.redija.com.br/api/og-ler?id=../../invalido',
    })) as Response;
    expect(badIdRes.status).toBe(404);

    const postRes = (await handler({
      method: 'POST',
      url: 'https://app.redija.com.br/api/og-ler?id=1AbCdEfGhIjKlMnOpQrStUv',
    })) as Response;
    expect(postRes.status).toBe(405);
  });
});
