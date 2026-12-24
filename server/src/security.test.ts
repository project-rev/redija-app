import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { createApp, createRateLimiter, extractClientIp, isOriginAllowed } from './app.ts';
import { processDocxExport } from './export.ts';
import {
  collectUnsafeLatexIncludesInProject,
  collectUnsafeTypstIncludesInProject,
  convertUpload,
  expandLatexPreamble,
  localPackageNames,
  moveTableNotesOutside,
  removeLocalPackages,
  normalizeAbntexEnvironments,
  pickMainFile,
  stripTypstTemplateWrappers,
} from './convert.ts';
import { findUnsafeLatexIncludes, findUnsafeTypstIncludes, isSafeRelativePath } from './pathSafety.ts';
import { ImportError, safeUnzip } from './zip.ts';

test('isSafeRelativePath recusa caminhos que escapam da pasta ou iniciam com hífen (argument injection)', () => {
  assert.equal(isSafeRelativePath('capitulos/intro.tex'), true);
  assert.equal(isSafeRelativePath('capitulos/'), true);
  assert.equal(isSafeRelativePath('../segredo'), false);
  assert.equal(isSafeRelativePath('a/../../b'), false);
  assert.equal(isSafeRelativePath('/etc/passwd'), false);
  assert.equal(isSafeRelativePath('C:/Windows'), false);
  assert.equal(isSafeRelativePath('~/x'), false);
  assert.equal(isSafeRelativePath('a\\b'), false);
  assert.equal(isSafeRelativePath('--lua-filter=pwn.bib'), false);
  assert.equal(isSafeRelativePath('-o=saida.json'), false);
  assert.equal(isSafeRelativePath('sub/-flag.tex'), false);
});

test('findUnsafeLatexIncludes detecta \\input absoluto, relativo para cima e via macro', () => {
  assert.deepEqual(findUnsafeLatexIncludes('\\input{capitulos/intro}\\include{cap2}'), []);
  assert.equal(findUnsafeLatexIncludes('\\input{/etc/passwd}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\input /proc/self/environ').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\include{../../x}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\def\\x{/etc/passwd}\\input{\\x}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\bibliography{refs,../outro}').length, 1);
});

test('findUnsafeTypstIncludes só aceita literais seguros', () => {
  assert.deepEqual(findUnsafeTypstIncludes('#import "@preview/abnt:0.1.0": *\n#include "cap1.typ"'), []);
  assert.deepEqual(findUnsafeTypstIncludes('#image("figs/a.png")'), []);
  assert.equal(findUnsafeTypstIncludes('#read("../../etc/passwd")').length, 1);
  assert.equal(findUnsafeTypstIncludes('#read("/et" + "c/passwd")').length, 1);
  assert.deepEqual(findUnsafeTypstIncludes('#figure(image("a.png", width: 80%))'), []);
  assert.equal(findUnsafeTypstIncludes('#let p = "/etc"\n#read(p)').length, 1);
});

test('stripTypstTemplateWrappers remove import de pacote e show rule com parênteses aninhados', () => {
  const src = '#import "@preview/abnt:0.1.0": abnt\n#show: abnt.with(titulo: "A (b)", autores: ("x", "y"))\n= Introdução\nTexto';
  const out = stripTypstTemplateWrappers(src);
  assert.ok(!out.includes('@preview'));
  assert.ok(!out.includes('abnt.with'));
  assert.ok(out.includes('= Introdução'));
});

test('moveTableNotesOutside tira \\fonte{} de dentro do ambiente table', () => {
  const src =
    '\\begin{figure}\\legend{Fonte: A}\\end{figure}\n\\begin{table}[h]\n\\caption{T}\n\\begin{tabular}{l}x\\end{tabular}\n\\fonte{Dados {IBGE}.}\n\\end{table}';
  const out = moveTableNotesOutside(src);
  assert.ok(out.includes('\\begin{figure}\\legend{Fonte: A}\\end{figure}'), 'figura intacta');
  assert.match(out, /\\end\{table\}\n\\fonte\{Dados \{IBGE\}\.\}/);
});

test('moveTableNotesOutside ignora tabelas comentadas e notas que atravessam comentários', () => {
  const commented = '%%\\begin{table}\n%%\\nota{texto que\n%%continua.}\n%%\\end{table}\nCorpo.';
  assert.equal(moveTableNotesOutside(commented), commented);

  const live = '\\begin{table}\n\\nota[Anotação]{A nota.} % comentário }\n\\end{table}';
  const out = moveTableNotesOutside(live);
  assert.match(out, /\\end\{table\}\n\\nota\[Anotação\]\{A nota\.\}/);
  assert.ok(!out.includes('comentário'));
});

test('normalizeAbntexEnvironments converte siglas, quadro e longtable', () => {
  const src = [
    '\\begin{siglas}',
    '\\setlength{\\itemsep}{0pt}',
    '\\item[AMAN] Academia Militar',
    '\\end{siglas}',
    '\\begin{quadro}[H]',
    '\\caption{Q}',
    '\\begin{longtable}{ll}',
    'a & b \\\\ \\endhead',
    '\\end{longtable}',
    '\\end{quadro}',
  ].join('\n');
  const out = normalizeAbntexEnvironments(src);
  assert.match(out, /\\begin\{redijasiglas\}\\begin\{description\}/);
  assert.ok(!out.includes('\\setlength'));
  assert.match(out, /\\begin\{redijaquadro\}\\begin\{table\}\[H\]/);
  assert.match(out, /\\begin\{tabular\}\{ll\}/);
  assert.ok(!out.includes('longtable') && !out.includes('\\endhead'));
  assert.match(out, /\\end\{table\}\\end\{redijaquadro\}/);

  const tabbing = normalizeAbntexEnvironments('\\begin{tabbing}\nxxxx \\= xxxx \\kill\nAPI \\> Interface\\\\\n\\end{tabbing}');
  assert.ok(!tabbing.includes('\\kill'));
  assert.match(tabbing, /API \\> Interface/);
});

test('removeLocalPackages tira só os pacotes .sty enviados no projeto', () => {
  const names = localPackageNames(['style/ucsal.sty', 'main.tex']);
  const src = '\\usepackage[portuguese]{style/ucsal}\n\\usepackage{graphicx,ucsal}\n\\usepackage{longtable}';
  const out = removeLocalPackages(src, names);
  assert.ok(!out.includes('ucsal'));
  assert.match(out, /\\usepackage\{graphicx\}/);
  assert.match(out, /\\usepackage\{longtable\}/);
});

test('expandLatexPreamble segue \\input do preâmbulo e ignora os comentados', () => {
  const files: Record<string, string> = {
    'documento.tex': '\\input{estrutura/preambulo}\n%\\input{estrutura/velho}\n\\begin{document}\nCorpo\n\\end{document}',
    'estrutura/preambulo.tex': '\\documentclass{abntex2}\n\\input{configuracoes/metadados}',
    'configuracoes/metadados.tex': '\\titulo{Sociometria}\n\\autor{Fulano}',
    'estrutura/velho.tex': '\\titulo{Antigo}',
  };
  const out = expandLatexPreamble('documento.tex', (f) => files[f]);
  assert.match(out, /\\titulo\{Sociometria\}/);
  assert.match(out, /\\autor\{Fulano\}/);
  assert.ok(!out.includes('Antigo'));
  assert.match(out, /\\begin\{document\}/);
});

test('pickMainFile escolhe o arquivo com \\begin{document} mesmo sem \\documentclass', () => {
  const texts: Record<string, string> = {
    'documento.tex': '\\input{estrutura/preambulo}\n\\begin{document}\n\\end{document}',
    'estrutura/preambulo.tex': '\\documentclass{abntex2}',
  };
  assert.equal(pickMainFile(Object.keys(texts), (f) => texts[f] ?? ''), 'documento.tex');
});

test('pickMainFile prefere .tex com \\documentclass', () => {
  const texts: Record<string, string> = {
    'capitulos/intro.tex': '\\chapter{Intro}',
    'main.tex': '\\documentclass{abntex2}',
    'README.md': '# leia',
  };
  assert.equal(pickMainFile(Object.keys(texts), (f) => texts[f] ?? ''), 'main.tex');
  assert.equal(pickMainFile(['README.md', 'tcc.md'], () => ''), 'tcc.md');
  assert.equal(pickMainFile(['x/doc.docx'], () => ''), 'x/doc.docx');
});

test('isOriginAllowed aceita localhost, origens exatas e curingas', () => {
  const allowed = ['https://redija.app', 'https://*.vercel.app'];
  assert.equal(isOriginAllowed('http://localhost:5173', allowed), true);
  assert.equal(isOriginAllowed('https://redija.app', allowed), true);
  assert.equal(isOriginAllowed('https://redija-git-x.vercel.app', allowed), true);
  assert.equal(isOriginAllowed('https://evil.com', allowed), false);
  assert.equal(isOriginAllowed('https://a.b.vercel.app', allowed), false);
});

test('safeUnzip extrai arquivos e recusa zips grandes demais', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'redija-test-'));
  try {
    const zip = zipSync({ 'main.tex': strToU8('\\documentclass{article}'), 'figs/a.png': new Uint8Array(10) });
    const files = await safeUnzip(zip, dir, { maxEntries: 10, maxUnzippedBytes: 1024 });
    assert.deepEqual(files.sort(), ['figs/a.png', 'main.tex']);
    assert.deepEqual((await readdir(dir)).sort(), ['figs', 'main.tex']);

    const big = zipSync({ 'big.txt': new Uint8Array(4096) });
    await assert.rejects(safeUnzip(big, dir, { maxEntries: 10, maxUnzippedBytes: 1024 }), ImportError);
    await assert.rejects(safeUnzip(zip, dir, { maxEntries: 1, maxUnzippedBytes: 1024 }), ImportError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('processDocxExport valida pacote OpenXML em pasta temporária e rejeita arquivos inválidos', async () => {
  const validZip = zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'),
    'word/document.xml': strToU8('<?xml version="1.0"?><w:document><w:body><w:p/></w:body></w:document>'),
  });
  const base64 = Buffer.from(validZip).toString('base64');
  const res = await processDocxExport({
    fileName: 'Meu Trabalho: 2026?.docx',
    docxBase64: base64,
    warnings: ['Aviso de teste'],
  });
  assert.equal(res.fileName, 'Meu Trabalho_ 2026_.docx');
  assert.equal(res.docxBase64, base64);
  assert.deepEqual(res.warnings, ['Aviso de teste']);

  const invalidZip = zipSync({ 'outro.txt': strToU8('sem document.xml'.repeat(10)) });
  await assert.rejects(
    processDocxExport({ docxBase64: Buffer.from(invalidZip).toString('base64') }),
    ImportError,
  );
});

test('safeUnzip bloqueia entradas cujo nome começa com hífen (SEC-01)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'redija-sec01-'));
  try {
    const maliciousZip = zipSync({
      'main.tex': strToU8('\\documentclass{article}\\begin{document}x\\end{document}'),
      '--lua-filter=filtro.bib': strToU8('@article{a, title={x}}'),
    });
    await assert.rejects(
      safeUnzip(maliciousZip, dir, { maxEntries: 10, maxUnzippedBytes: 4096 }),
      ImportError,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('findUnsafeLatexIncludes bloqueia comment-splitting, 2º arg de \\subimport, \\InputIfFileExists e primitivas TeX (SEC-02)', () => {
  assert.deepEqual(
    findUnsafeLatexIncludes(
      '\\documentclass[12pt]{abntex2}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amsmath,amssymb}\n\\subimport{capitulos/}{intro.tex}',
    ),
    [],
  );
  assert.equal(findUnsafeLatexIncludes('\\input%comentario\n{/etc/passwd}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\subimport{capitulos/}{../../etc/passwd}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\InputIfFileExists{/etc/passwd}{sim}{nao}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\IfFileExists{../segredo}{sim}{nao}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\usepackage{graphicx,../pacote}').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\openin1=/etc/passwd').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\@@input /etc/passwd').length, 1);
  assert.equal(findUnsafeLatexIncludes('\\csname input\\endcsname{/etc/passwd}').length, 1);
});

test('collectUnsafeLatexIncludesInProject e convertUpload bloqueiam LFI escondido em .sty/.cls ou arquivos incluídos (SEC-02)', async () => {
  const virtualFiles: Record<string, string> = {
    'main.tex': '\\documentclass{article}\n\\usepackage{meupacote}\n\\input{dados/trecho.txt}\n\\begin{document}Oi\\end{document}',
    'meupacote.sty': '\\ProvidesPackage{meupacote}\n\\verbatiminput{/etc/passwd}',
    'dados/trecho.txt': '\\input{../../segredo}',
  };
  const unsafe = await collectUnsafeLatexIncludesInProject(
    Object.keys(virtualFiles),
    'main.tex',
    async (f) => virtualFiles[f] ?? '',
  );
  assert.equal(unsafe.length, 2);

  // Valida o fluxo completo de convertUpload antes de invocar o Pandoc
  const styZip = zipSync({
    'main.tex': strToU8('\\documentclass{article}\\usepackage{inst}\\begin{document}Oi\\end{document}'),
    'inst.sty': strToU8('\\input{/etc/passwd}'),
  });
  await assert.rejects(
    convertUpload('projeto.zip', styZip),
    /referencia arquivos fora do projeto/,
  );
});

test('collectUnsafeTypstIncludesInProject segue #include de extensões arbitrárias (SEC-02)', async () => {
  const virtualFiles: Record<string, string> = {
    'main.typ': '#include "anexos/bloco.txt"\n= Título',
    'anexos/bloco.txt': '#read("../../etc/passwd")',
  };
  const unsafe = await collectUnsafeTypstIncludesInProject(
    Object.keys(virtualFiles),
    async (f) => virtualFiles[f] ?? '',
  );
  assert.equal(unsafe.length, 1);
});

test('isOriginAllowed bloqueia localhost não listado em produção e respeita allowlist (SEC-06)', () => {
  const prodAllowed = ['https://app.redija.com.br'];
  assert.equal(isOriginAllowed('http://localhost:5173', prodAllowed, true), false);
  assert.equal(isOriginAllowed('http://127.0.0.1:3000', prodAllowed, true), false);
  assert.equal(isOriginAllowed('https://app.redija.com.br', prodAllowed, true), true);

  const devAllowed = ['https://dev.redija.com.br', 'http://localhost:3000'];
  assert.equal(isOriginAllowed('http://localhost:3000', devAllowed, true), true);
  assert.equal(isOriginAllowed('http://localhost:9999', devAllowed, true), false);
});

test('extractClientIp e createRateLimiter impedem bypass por spoofing de X-Forwarded-For e limitam memória (SEC-06)', async () => {
  assert.equal(extractClientIp('1.2.3.4, 5.6.7.8, 203.0.113.50'), '203.0.113.50');
  assert.equal(extractClientIp(undefined, '198.51.100.10'), '198.51.100.10');
  assert.equal(extractClientIp('', undefined), 'local');

  const limiter = createRateLimiter(2, 3);
  assert.equal(limiter('ip-1'), true);
  assert.equal(limiter('ip-1'), true);
  assert.equal(limiter('ip-1'), false);

  // Evicção com memória limitada quando novas chaves chegam na mesma janela
  assert.equal(limiter('ip-2'), true);
  assert.equal(limiter('ip-3'), true);
  assert.equal(limiter('ip-4'), true);

  // Valida no app Hono que trocar o primeiro IP de X-Forwarded-For não burla o rate limit
  const app = createApp();
  let lastStatus = 200;
  for (let i = 0; i < 15; i++) {
    const res = await app.request('http://localhost/export', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `10.0.0.${i}, 203.0.113.99`,
      },
      body: JSON.stringify({}),
    });
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429);
});

