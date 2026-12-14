// AceCommons - ponte (roda no servidor da Oracle, ao lado do ACE Desk).
// O PC do estudio se conecta aqui (WebSocket de saida). O tablet entra com senha e os pedidos
// dele sao repassados pro PC, que responde com a mesma tela e as mesmas rotas do app do PC.
'use strict';
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORTA = +(process.env.PORTA || 8795);
const BASE = (process.env.BASE || '/commons').replace(/\/$/, '');
// a senha e a chave do PC chegam so como hash (scrypt e sha256): nada que sirva pra entrar fica salvo
const SENHA_HASH = process.env.SENHA_HASH || '';
const PC_HASH = (process.env.PC_HASH || '').toLowerCase();
const SEGREDO = process.env.SEGREDO || crypto.randomBytes(32).toString('hex');
const DIAS = 30;
if (!SENHA_HASH || !/^[0-9a-f]{64}$/.test(PC_HASH)) { console.error('Falta SENHA_HASH ou PC_HASH'); process.exit(1); }

// arquivos do atalho na tela inicial (servidos aqui mesmo, sem depender do PC)
const fs = require('fs'); const path = require('path');
const PUBLICO = { '/manifest.webmanifest': 'application/manifest+json', '/icone-192.png': 'image/png', '/icone-512.png': 'image/png' };
const log = (m) => console.log(new Date().toISOString(), m);
function senhaOk(senha) {
  // formato: scrypt$N$r$p$salHex$hashHex
  const [tipo, N, r, p, sal, h] = SENHA_HASH.split('$');
  if (tipo !== 'scrypt' || !h) return false;
  const calc = crypto.scryptSync(String(senha), Buffer.from(sal, 'hex'), h.length / 2, { N: +N, r: +r, p: +p, maxmem: 256 * 1024 * 1024 });
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}
const pcOk = (token) => igual(crypto.createHash('sha256').update(String(token)).digest('hex'), PC_HASH);
const igual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

// ---------- sessao do tablet (cookie assinado) ----------
const assina = (v) => crypto.createHmac('sha256', SEGREDO).update(v).digest('base64url');
function novaSessao() { const exp = Date.now() + DIAS * 864e5; const v = `${exp}.${crypto.randomBytes(9).toString('base64url')}`; return `${v}.${assina(v)}`; }
function sessaoOk(req) {
  const c = String(req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith('ace_s='));
  if (!c) return false;
  const t = c.slice(6); const i = t.lastIndexOf('.'); if (i < 0) return false;
  const v = t.slice(0, i), s = t.slice(i + 1);
  try { if (!igual(assina(v), s)) return false; } catch (e) { return false; }
  return +v.split('.')[0] > Date.now();
}
// limite de tentativas de senha por IP: 6 a cada 15 min
const tentativas = new Map();
function bloqueado(ip) { const t = (tentativas.get(ip) || []).filter((x) => Date.now() - x < 15 * 60e3); tentativas.set(ip, t); return t.length >= 6; }
const ipDe = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// ---------- o PC ----------
let pc = null; let pcInfo = { nome: 'PC Estúdio', desde: 0, ping: 0 };
const pendentes = new Map();
function pedirAoPC(metodo, caminho, corpo, range) {
  return new Promise((res) => {
    if (!pc) return res({ status: 503, tipoConteudo: 'text/plain; charset=utf-8', corpo: Buffer.from('PC offline').toString('base64') });
    const id = crypto.randomBytes(8).toString('hex');
    const tm = setTimeout(() => { pendentes.delete(id); res({ status: 504, tipoConteudo: 'text/plain; charset=utf-8', corpo: Buffer.from('O PC demorou demais pra responder.').toString('base64') }); }, 15 * 60e3);
    pendentes.set(id, (r) => { clearTimeout(tm); res(r); });
    try { pc.send(JSON.stringify({ tipo: 'pedido', id, metodo, caminho, range: range || undefined, corpo: corpo ? corpo.toString('base64') : '' })); }
    catch (e) { pendentes.delete(id); clearTimeout(tm); res({ status: 503, tipoConteudo: 'text/plain', corpo: '' }); }
  });
}

// ---------- paginas simples ----------
const ESTILO = `<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#121212;color:#EDEDED;font:16px/1.5 "Segoe UI",system-ui,sans-serif;padding:24px}
.c{width:100%;max-width:420px;background:#181818;border:1px solid #2A2A2A;border-radius:22px;padding:32px;display:flex;flex-direction:column;gap:16px}
h1{margin:0;font-size:28px}p{margin:0;color:#A3A3A3}label{font-size:13px;color:#A3A3A3}
input{height:54px;border-radius:12px;background:#0E0E0E;border:1px solid #333;color:#EDEDED;padding:0 16px;font:inherit;font-size:17px}
input:focus{outline:2px solid #FF4A1C}button,a.b{height:56px;border-radius:14px;background:#FF4A1C;border:none;color:#fff;font:inherit;font-weight:600;font-size:17px;cursor:pointer;display:flex;align-items:center;justify-content:center;text-decoration:none}
.e{color:#FF6B5B}.l{display:flex;align-items:center;gap:12px}.l img{width:48px;height:48px}</style>`;
const pagina = (corpo) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#121212"><title>AceCommons</title><link rel="manifest" href="${BASE}/manifest.webmanifest"><link rel="apple-touch-icon" href="${BASE}/icone-192.png"><link rel="icon" href="${BASE}/icone-192.png">${ESTILO}</head><body><div class="c">${corpo}</div></body></html>`;
const telaEntrar = (erro) => pagina(`<div class="l"><img src="${BASE}/icone.png" alt=""><h1>AceCommons</h1></div><p>Entrar no PC do estúdio</p>
<form method="post" action="${BASE}/entrar" style="display:flex;flex-direction:column;gap:12px"><label for="s">Senha</label><input id="s" name="senha" type="password" autocomplete="current-password" autofocus required>
${erro ? `<p class="e">${erro}</p>` : ''}<button type="submit">Entrar</button></form>`);
const telaOffline = () => pagina(`<h1>PC do estúdio fora do ar</h1><p>O AceCommons está fechado no PC, ou o PC está desligado, hibernando ou sem internet.</p><p>Ligue ou acorde o PC (ex.: pelo ACE Desk). O AceCommons abre sozinho com o Windows e se conecta em até 1 minuto.</p><a class="b" href="${BASE}/">Tentar de novo</a>`);

// ---------- HTTP ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const envia = (code, ct, data, extra) => { res.writeHead(code, { 'Content-Type': ct, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...(extra || {}) }); res.end(data); };
  try {
    if (u.pathname === BASE) return envia(302, 'text/plain', '', { Location: BASE + '/' });
    if (!u.pathname.startsWith(BASE + '/')) return envia(404, 'text/plain', '');
    const rota = u.pathname.slice(BASE.length) || '/';

    if (PUBLICO[rota]) { try { return envia(200, PUBLICO[rota], fs.readFileSync(path.join(__dirname, 'publico', rota.slice(1))), { 'Cache-Control': 'public, max-age=86400' }); } catch (e) { return envia(404, 'text/plain', ''); } }
    if (rota === '/saude') return envia(200, 'application/json', JSON.stringify({ ok: true, pc: !!pc }));
    if (rota === '/entrar') {
      if (req.method !== 'POST') return envia(200, 'text/html; charset=utf-8', telaEntrar(''));
      const ip = ipDe(req);
      if (bloqueado(ip)) return envia(429, 'text/html; charset=utf-8', telaEntrar('Muitas tentativas. Espere 15 minutos.'));
      let b = ''; for await (const c of req) { b += c; if (b.length > 4096) break; }
      const senha = new URLSearchParams(b).get('senha') || '';
      if (!senhaOk(senha)) { tentativas.get(ip).push(Date.now()); log(`senha errada (${ip})`); return envia(401, 'text/html; charset=utf-8', telaEntrar('Senha errada.')); }
      log(`tablet entrou (${ip})`);
      return envia(302, 'text/plain', '', { Location: BASE + '/', 'Set-Cookie': `ace_s=${novaSessao()}; Path=${BASE}; Max-Age=${DIAS * 86400}; HttpOnly; Secure; SameSite=Lax` });
    }
    if (rota === '/sair') return envia(302, 'text/plain', '', { Location: BASE + '/entrar', 'Set-Cookie': `ace_s=; Path=${BASE}; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
    // o icone aparece na tela de entrar, antes da senha: repassa so ele
    const livre = rota === '/icone.png';
    if (!livre && !sessaoOk(req)) {
      if (rota === '/' || rota === '/index.html') return envia(302, 'text/plain', '', { Location: BASE + '/entrar' });
      return envia(401, 'application/json', JSON.stringify({ erro: 'Entre de novo com a senha.' }));
    }
    if (rota === '/estado') return envia(200, 'application/json', JSON.stringify({ pc: !!pc, nome: pcInfo.nome, ping: pcInfo.ping }));
    if (!pc) {
      if (rota === '/' || rota === '/index.html') return envia(503, 'text/html; charset=utf-8', telaOffline());
      return envia(503, 'application/json', JSON.stringify({ erro: 'O PC do estúdio está offline.' }));
    }
    let corpo = null;
    if (req.method === 'POST') {
      const ch = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 30e6) return envia(413, 'text/plain', 'grande demais'); ch.push(c); }
      corpo = Buffer.concat(ch);
    } else if (req.method !== 'GET') return envia(405, 'text/plain', '');
    const r = await pedirAoPC(req.method, rota + u.search, corpo, req.headers.range);
    if (r.status === 503 && (rota === '/' || rota === '/index.html')) return envia(503, 'text/html; charset=utf-8', telaOffline());
    const extra = {};
    if (r.faixa) extra['Content-Range'] = String(r.faixa);
    if (r.faixas) extra['Accept-Ranges'] = String(r.faixas);
    return envia(r.status || 502, r.tipoConteudo || 'application/octet-stream', Buffer.from(r.corpo || '', 'base64'), extra);
  } catch (e) { log('erro: ' + e.message); try { envia(500, 'text/plain', 'erro'); } catch (e2) {} }
});
server.requestTimeout = 0; server.headersTimeout = 60e3;

// ---------- WebSocket do PC ----------
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
server.on('upgrade', (req, sock, head) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== BASE + '/pc') return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => {
    let ok = false;
    const prazo = setTimeout(() => { if (!ok) ws.close(); }, 10e3);
    ws.on('message', (data) => {
      let m; try { m = JSON.parse(data.toString('utf8')); } catch (e) { return; }
      if (!ok) {
        if (m.tipo === 'entrar' && pcOk(m.token || '')) {
          ok = true; clearTimeout(prazo);
          if (pc && pc !== ws) { try { pc.close(); } catch (e) {} }
          pc = ws; pcInfo = { nome: String(m.nome || 'PC Estúdio').slice(0, 40), desde: Date.now(), ping: 0 };
          ws.send(JSON.stringify({ tipo: 'ok' })); log(`PC conectou (${ipDe(req)})`);
        } else { try { ws.send(JSON.stringify({ tipo: 'negado' })); } catch (e) {} log(`PC com chave errada (${ipDe(req)})`); ws.close(); }
        return;
      }
      if (m.tipo === 'pong') { pcInfo.ping = Date.now() - (+m.t || Date.now()); return; }
      if (m.tipo === 'resposta') { const f = pendentes.get(m.id); if (f) { pendentes.delete(m.id); f(m); } }
    });
    ws.on('close', () => { if (pc === ws) { pc = null; log('PC desconectou'); } });
    ws.on('error', () => {});
  });
});
setInterval(() => { if (pc) { try { pc.send(JSON.stringify({ tipo: 'ping', t: Date.now() })); } catch (e) {} } }, 25e3);

server.listen(PORTA, '0.0.0.0', () => log(`ponte do AceCommons ouvindo na porta ${PORTA}, caminho ${BASE}/`));
