/* Aba Revisão (pedido do usuário em 30/12/2026).
 *
 * À meia-noite um robô confere no Controle Celular as saídas que a equipe lançou no dia anterior: a conta tem de ser a do
 * caixa e a categoria tem de combinar com o que foi comprado. O que estava errado ele corrige lá e conta aqui, por 2 dias.
 * Quem lê e corrige é o robô; esta aba só mostra a chave "robo_revisao_saidas":
 *   { em, estado, texto, fora: [quem não entra], lotes: [{ id, de, ate, em, apaga, itens: [{ n, q, d, v, h, l, c0, c1, k0, k1, s, p }] }] }
 *   q quem lançou · d data · v valor · h histórico · l loja · c0→c1 categoria · k0→k1 conta · s certa|trocada|conferir|erro · p motivo
 * Nenhum dado real fica neste arquivo (o repositório é público). */
(function (raiz) {
'use strict';
const CHAVE = 'robo_revisao_saidas';
const $q = s => document.querySelector(s);
const nome = t => String(t || '').toLowerCase().replace(/(^|[\s.])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, m => m.toLowerCase());
const dma = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
const dm = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
const hora = iso => { const d = new Date(iso), z = n => String(n).padStart(2, '0'); return isNaN(d) ? '' : `${z(d.getDate())}/${z(d.getMonth() + 1)} às ${z(d.getHours())}:${z(d.getMinutes())}`; };
const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const mudou = i => i.s === 'trocada' || (i.s === 'conferir' && (i.c1 || i.k1));
const FILTROS = { tudo: { nome: 'Tudo', vale: () => true }, mudou: { nome: 'O que mudou', vale: mudou }, conferir: { nome: 'Conferir', vale: i => i.s === 'conferir' || i.s === 'erro' } };
let DADOS = null, FILTRO = 'tudo';

async function carregar() {
    const { data, error } = await sb.from('app_state').select('value').eq('key', CHAVE).maybeSingle();
    if (error) throw error;
    return (data && data.value) || {};
}

const troca = (rotulo, antes, depois) => `<div class="rv-campo"><span class="rv-rot">${rotulo}</span><span>${depois
    ? `<del>${esc(antes || 'em branco')}</del> <span aria-hidden="true">→</span> <ins>${esc(depois)}</ins>` : esc(antes || 'em branco')}</span></div>`;
const selo = i => i.s === 'erro' ? '<span class="pill down">Não trocou</span>' : i.s === 'conferir' ? '<span class="pill up">Conferir</span>'
    : i.s === 'trocada' ? '<span class="pill ok">Trocada</span>' : '<span class="rv-certa">Já estava certa</span>';

function linha(i) {
    const aviso = i.s === 'conferir' || i.s === 'erro';
    return `<li class="rv-it"><div class="rv-oque"><b>${esc(i.h)}</b><small>${[dm(i.d), nome(i.l), i.c1 && i.p ? 'entendi: ' + i.p : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
        <div class="rv-valor">${brl(+i.v || 0)}</div>${troca('Categoria', i.c0, i.c1)}${troca('Conta', i.k0, i.k1)}<div class="rv-selo${i.s === 'trocada' ? ' rv-so-pc' : ''}">${selo(i)}</div>
        ${aviso && i.p ? `<p class="rv-aviso">${esc(i.p)}</p>` : ''}</li>`;
}

function pessoa(q, itens, aberta) {
    const n = itens.filter(mudou).length, c = itens.filter(i => i.s === 'conferir' || i.s === 'erro').length;
    const ordem = i => i.s === 'erro' ? 0 : i.s === 'conferir' ? 1 : i.s === 'trocada' ? 2 : 3;
    return `<details class="rv-pessoa"${aberta ? ' open' : ''}><summary><b>${esc(q ? nome(q) : 'Sem nome')}</b><span class="rv-soma">${pl(itens.length, 'saída', 'saídas')} · ${brl(itens.reduce((t, i) => t + (+i.v || 0), 0))}</span>
        <span class="rv-selos">${n ? `<span class="pill ok">${pl(n, 'trocada', 'trocadas')}</span>` : ''}${c ? `<span class="pill up">${c} para conferir</span>` : ''}</span></summary>
        <ul class="rv-lista">${[...itens].sort((a, b) => ordem(a) - ordem(b) || String(a.d).localeCompare(String(b.d)) || a.n - b.n).map(linha).join('')}</ul></details>`;
}

function lote(l) {
    const it = l.itens || [], vistos = it.filter(FILTROS[FILTRO].vale), por = new Map();
    vistos.forEach(i => { if (!por.has(i.q)) por.set(i.q, []); por.get(i.q).push(i); });
    const grupos = [...por].sort((a, b) => b[1].filter(mudou).length - a[1].filter(mudou).length || b[1].length - a[1].length || a[0].localeCompare(b[0]));
    const kpi = (rot, val, sub, cls = '') => `<div><small>${rot}</small><b class="${cls}">${val}</b><span>${sub}</span></div>`;
    const cat = it.filter(i => i.c1 && i.s !== 'erro').length, con = it.filter(i => i.k1 && i.s !== 'erro').length, conf = it.filter(FILTROS.conferir.vale).length;
    return `<section class="card rv-lote"><h3>${l.de === l.ate ? 'Saídas de ' + dma(l.de) : `Saídas de ${dm(l.de)} a ${dma(l.ate)}`}</h3>
        <p class="robo-meta">Revisado em ${hora(l.em)}. Some daqui em ${hora(l.apaga)}.</p>
        ${!it.length ? '<p>Ninguém da equipe lançou saída nesse dia.</p>' : `<div class="ex-cards rv-num">${kpi('Lançadas pela equipe', it.length, brl(it.reduce((t, i) => t + (+i.v || 0), 0)))}
        ${kpi('Categorias trocadas', cat, cat ? 'não combinavam com a compra' : 'todas combinavam', cat ? 'ok' : '')}${kpi('Contas trocadas', con, con ? 'estavam em outra conta' : 'todas já no caixa', con ? 'ok' : '')}
        ${kpi('Para conferir', conf, conf ? 'veja o aviso em cada uma' : 'nada pendente', conf ? 'wa' : '')}</div>
        ${grupos.length ? grupos.map(([q, x]) => pessoa(q, x, vistos.length <= 15 || FILTRO === 'conferir')).join('') : '<p class="robo-meta">Nada neste filtro.</p>'}`}</section>`;
}

function desenhar() {
    const box = $q('#rvConteudo'); if (!box) return;
    const d = DADOS || {}, agora = Date.now(), lotes = (d.lotes || []).filter(l => Date.parse(l.apaga) > agora);
    const n = f => lotes.reduce((t, l) => t + (l.itens || []).filter(FILTROS[f].vale).length, 0);
    const quando = $q('#rvQuando'), msgBox = $q('#rvMsg');
    quando.textContent = [d.em ? 'Última revisão: ' + hora(d.em) + '.' : '', (d.fora || []).length ? 'Não entram: ' + d.fora.map(nome).join(', ').replace(/, ([^,]*)$/, ' e $1') + '.' : ''].filter(Boolean).join(' ');
    msgBox.textContent = d.estado === 'erro' ? '⚠️ ' + (d.texto || 'A última revisão não terminou.') : d.em && agora - Date.parse(d.em) > 27 * 36e5 ? '⚠️ O robô não revisou na última meia-noite. Veja se o computador está ligado.' : '';
    msgBox.className = 'robo-comando-status' + (msgBox.textContent ? ' erro' : '');
    box.innerHTML = (lotes.length ? `<div class="mx-filter rv-filtros" role="group" aria-label="Mostrar">${Object.keys(FILTROS).map(f =>
        `<button type="button" class="${f === FILTRO ? 'on' : ''}" aria-pressed="${f === FILTRO}" onclick="rvFiltrar('${f}')">${FILTROS[f].nome} (${n(f)})</button>`).join('')}</div>` : '')
        + (lotes.map(lote).join('') || '<section class="card"><p>Nada para mostrar agora. O robô revisa as saídas da equipe toda noite, à meia-noite.</p></section>');
}

raiz.rvFiltrar = f => { FILTRO = f; desenhar(); };
raiz.renderRevisao = async function () {
    const box = $q('#rvConteudo'); if (!box) return;
    if (!sb) { box.innerHTML = '<p class="robo-meta">Entre na sua conta para ver a revisão.</p>'; return; }
    if (!DADOS) box.innerHTML = '<p class="robo-meta">Carregando…</p>';
    try { DADOS = await carregar(); desenhar(); }
    catch (e) { box.innerHTML = '<p class="robo-meta">Não consegui ler a revisão: ' + esc(e.message) + '</p>'; }
};
})(window);
