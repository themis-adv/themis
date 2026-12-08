import { INestApplication } from '@nestjs/common';
import { createServer, Server } from 'node:net';
import request from 'supertest';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

describe('Documentos (13): biblioteca, versões, modelos, minutas e compartilhamento', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('upload, versões imutáveis com hash, restauração sem perda, busca e sigilo', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const aux = await invite(ag, app, mail, `aux_d_${Date.now()}@teste.com.br`, 'auxiliar');
    const folder = (await ag.post('/documents/folders').send({ name: 'Provas' }).expect(201)).body;
    await ag.post('/documents/folders').send({ name: 'provas' }).expect(409);
    const sub = (await ag.post('/documents/folders').send({ name: 'Fotos', parentId: folder.id }).expect(201)).body;
    await ag.patch(`/documents/folders/${folder.id}`).send({ parentId: sub.id }).expect(400); // ciclo

    // conteúdo inválido para a extensão é recusado
    await ag.post('/documents').attach('file', Buffer.from('não é pdf'), { filename: 'x.pdf', contentType: 'application/pdf' }).expect(400);
    const d = (await ag.post('/documents').field('folderId', folder.id).field('category', 'prova').field('tags', 'Laudo,urgente')
      .attach('file', Buffer.from('Laudo pericial: dano moral comprovado.'), { filename: 'laudo.txt', contentType: 'text/plain' }).expect(201)).body;
    expect(d).toMatchObject({ isEvidence: true, tags: ['laudo', 'urgente'], currentVersion: 1 });
    expect(d.searchText).toBeUndefined();

    await ag.post(`/documents/${d.id}/versions`).field('comment', 'Corrigido').attach('file', Buffer.from('Laudo pericial v2.'), { filename: 'laudo.txt', contentType: 'text/plain' }).expect(201);
    await ag.post(`/documents/${d.id}/versions/1/restore`).send({}).expect(201);
    const det = (await ag.get(`/documents/${d.id}`).expect(200)).body;
    expect(det.versions.map((v: any) => v.version)).toEqual([3, 2, 1]);
    expect(det.versions[0].sha256).toBe(det.versions[2].sha256);
    expect(det.versions[0].comment).toMatch(/Restaurada a partir da versão 1/);
    expect(det.versions[0].scanStatus).toBe('nao_verificado');
    const v1 = await ag.get(`/documents/${d.id}/versions/1/file`).expect(200);
    expect(v1.text).toContain('dano moral');
    expect((await ag.get(`/documents/${d.id}/versions/2/preview`).expect(200)).body).toMatchObject({ kind: 'text', text: 'Laudo pericial v2.' });

    // busca por conteúdo devolve o documento, sem o texto indexado
    const s = (await ag.get('/documents?q=dano moral').expect(200)).body;
    expect(s.rows.map((r: any) => r.id)).toEqual([d.id]);
    expect(s.rows[0].searchText).toBeUndefined();
    await ag.delete(`/documents/folders/${folder.id}`).expect(409); // pasta não vazia

    // documento sigiloso: invisível ao auxiliar, inclusive na busca por conteúdo
    const secret = (await ag.post('/documents').field('restricted', 'true').attach('file', Buffer.from('Estratégia confidencial XPTO'), { filename: 'estrategia.txt', contentType: 'text/plain' }).expect(201)).body;
    expect((await aux.ag.get('/documents?q=XPTO').expect(200)).body.total).toBe(0);
    await aux.ag.get(`/documents/${secret.id}`).expect(404);
    await aux.ag.get(`/documents/${secret.id}/versions/1/file`).expect(404);
    await ag.patch(`/documents/${secret.id}`).send({ allowedUserIds: [aux.userId] }).expect(200);
    await aux.ag.get(`/documents/${secret.id}`).expect(200);

    // prova não pode ser desmarcada por quem não aprova; nunca há exclusão
    await aux.ag.patch(`/documents/${d.id}`).send({ isEvidence: false }).expect(403);
    await aux.ag.delete(`/documents/${d.id}`).expect(404);
  });

  it('modelo versionado com variáveis escapadas, faltantes bloqueiam, minuta com revisão humana e exportação', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_d_${Date.now()}@teste.com.br`, 'advogado');
    const c = (await ag.post('/contacts').send({ kind: 'PF', name: 'Maria <b>Silva</b> & Filhos', document: '52998224725', email: 'maria@cliente.com.br' }).expect(201)).body;
    const t = (await ag.post('/document-templates').send({
      name: 'Procuração ad judicia', kind: 'procuracao',
      body: '<h1 style="text-align:center">PROCURAÇÃO</h1><p onclick="x()">Outorgante: <strong>{cliente.nome}</strong>, CPF {cliente.documento}, nomeia {advogado.nome}, para atuar na {campo.vara}.</p><script>alert(1)</script>',
    }).expect(201)).body;
    expect(t.body).not.toMatch(/script|onclick/);
    expect(t.requiredVars).toEqual(['cliente.nome', 'cliente.documento', 'advogado.nome', 'campo.vara']);

    const p = (await ag.post(`/document-templates/${t.id}/preview`).send({ contactId: c.id }).expect(201)).body;
    expect(p).toMatchObject({ ok: false, missing: ['campo.vara'] });
    const body = { templateId: t.id, title: 'Procuração Maria', contactId: c.id };
    expect((await ag.post('/documents/drafts').send(body).expect(422)).body.missing).toEqual(['campo.vara']);
    const draft = (await ag.post('/documents/drafts').send({ ...body, values: { 'campo.vara': '2ª Vara Cível' } }).expect(201)).body;
    expect(draft).toMatchObject({ kind: 'minuta', reviewStatus: 'rascunho', templateId: t.id });
    const prev = (await ag.get(`/documents/${draft.id}/versions/1/preview`).expect(200)).body;
    expect(prev.html).toContain('Maria &lt;b&gt;Silva&lt;/b&gt; &amp; Filhos');
    expect(prev.html).toContain('529.982.247-25');

    // nova versão do modelo desativa a anterior; a minuta continua apontando para a versão usada
    const t2 = (await ag.put(`/document-templates/${t.id}`).send({ name: 'Procuração ad judicia', kind: 'procuracao', body: '<p>{cliente.nome}</p>' }).expect(200)).body;
    expect(t2.version).toBe(2);
    await ag.post('/documents/drafts').send({ ...body, values: { 'campo.vara': 'x' } }).expect(409);
    await ag.put(`/document-templates/${t.id}`).send({ name: 'xx', kind: 'procuracao', body: '<p>x</p>' }).expect(409);

    // edição gera versão; conflito de edição simultânea; revisão por outra pessoa
    await ag.put(`/documents/${draft.id}/draft`).send({ html: '<p>Texto <em>revisado</em></p><img src=x onerror=alert(1)>', baseVersion: 1 }).expect(200);
    await ag.put(`/documents/${draft.id}/draft`).send({ html: '<p>outro</p>', baseVersion: 1 }).expect(409);
    const pv = (await ag.get(`/documents/${draft.id}/versions/2/preview`).expect(200)).body;
    expect(pv.html).toBe('<p>Texto <em>revisado</em></p>');
    await ag.post(`/documents/${draft.id}/review`).send({ decision: 'aprovar' }).expect(409);
    await ag.post(`/documents/${draft.id}/review`).send({ decision: 'enviar' }).expect(201);
    await adv.ag.post(`/documents/${draft.id}/review`).send({ decision: 'aprovar' }).expect(201);

    const pdf = await ag.get(`/documents/${draft.id}/export?format=pdf`).buffer(true).parse(binary).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const docx = await ag.get(`/documents/${draft.id}/export?format=docx`).buffer(true).parse(binary).expect(200);
    expect((docx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    // editar depois de revisada volta para rascunho
    await adv.ag.put(`/documents/${draft.id}/draft`).send({ html: '<p>ajuste</p>', baseVersion: 2 }).expect(200);
    expect((await ag.get(`/documents/${draft.id}`).expect(200)).body).toMatchObject({ reviewStatus: 'rascunho', reviewedById: null });
    void userId;
  });

  it('link de compartilhamento: só arquivos escolhidos e visíveis, expira, revoga e registra envio do cliente', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const c = (await ag.post('/contacts').send({ kind: 'PF', name: 'João Cliente', email: 'joao@cliente.com.br' }).expect(201)).body;
    const pub = (await ag.post('/documents').field('contactId', c.id).field('clientVisible', 'true').attach('file', PDF, { filename: 'sentenca.pdf', contentType: 'application/pdf' }).expect(201)).body;
    const priv = (await ag.post('/documents').field('contactId', c.id).attach('file', PDF, { filename: 'interno.pdf', contentType: 'application/pdf' }).expect(201)).body;
    await ag.post('/shares').send({ title: 'xx', documentIds: [priv.id], expiresInDays: 7 }).expect(422);
    await ag.post('/shares').send({ title: 'xx', documentIds: [pub.id], expiresInDays: 90 }).expect(400);
    const sh = (await ag.post('/shares').send({ title: 'Documentos do processo', documentIds: [pub.id], contactId: c.id, expiresInDays: 7, allowUpload: true, sendEmail: true }).expect(201)).body;
    expect(sh.emailed).toBe(true);
    expect(mail.sent.at(-1)!.to).toBe('joao@cliente.com.br');
    const token = sh.url.split('/').pop();

    const http = request(app.getHttpServer());
    const view = (await http.get(`/api/public/shares/${token}`).expect(200)).body;
    expect(view.documents.map((d: any) => d.id)).toEqual([pub.id]);
    await http.get(`/api/public/shares/${token}/documents/${priv.id}`).expect(404);
    await http.get(`/api/public/shares/${token}/documents/${pub.id}`).expect(200);
    await http.post(`/api/public/shares/${token}/upload`).attach('file', PDF, { filename: 'rg.pdf', contentType: 'application/pdf' }).expect(403); // sem CSRF
    await http.post(`/api/public/shares/${token}/upload`).set('x-themis-csrf', '1').field('note', 'RG frente e verso').attach('file', PDF, { filename: 'rg.pdf', contentType: 'application/pdf' }).expect(201);
    const recv = (await ag.get(`/documents?contactId=${c.id}&tag=enviado_pelo_cliente`).expect(200)).body;
    expect(recv.rows[0]).toMatchObject({ source: 'cliente', title: 'rg' });
    const det = (await ag.get(`/shares/${sh.id}`).expect(200)).body;
    expect(det.events.map((e: any) => e.action).sort()).toEqual(['aberto', 'download', 'envio']);
    expect((await ag.get('/notifications').expect(200)).body.rows.some((n: any) => n.kind === 'documento_cliente')).toBe(true);

    await ag.post(`/shares/${sh.id}/revoke`).expect(201);
    await http.get(`/api/public/shares/${token}`).expect(410);
    // outro escritório não enxerga o link
    const other = await signupAndLogin(app, mail);
    await other.ag.get(`/shares/${sh.id}`).expect(404);
    await other.ag.get(`/documents/${pub.id}`).expect(404);
  });

  it('antivírus (ClamAV INSTREAM): bloqueia arquivo infectado e recusa quando indisponível', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const server: Server = createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.subarray(-4).equals(Buffer.alloc(4))) sock.end(buf.includes(Buffer.from('EICAR')) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    process.env.CLAMAV_HOST = '127.0.0.1';
    process.env.CLAMAV_PORT = String((server.address() as any).port);
    try {
      const ok = (await ag.post('/documents').attach('file', Buffer.from('limpo'), { filename: 'a.txt', contentType: 'text/plain' }).expect(201)).body;
      expect((await ag.get(`/documents/${ok.id}`).expect(200)).body.versions[0].scanStatus).toBe('limpo');
      await ag.post('/documents').attach('file', Buffer.from('X5O!P%@AP EICAR test'), { filename: 'v.txt', contentType: 'text/plain' }).expect(422);
      process.env.CLAMAV_PORT = '1';
      await ag.post('/documents').attach('file', Buffer.from('limpo'), { filename: 'a.txt', contentType: 'text/plain' }).expect(503);
    } finally {
      delete process.env.CLAMAV_HOST;
      delete process.env.CLAMAV_PORT;
      server.close();
    }
  });
});

function binary(res: any, cb: (e: Error | null, b: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}
