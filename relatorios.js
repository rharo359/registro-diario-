/* Aba Relatórios — "visão de dono" (pedido do usuário em 23/12/2026).
 *
 * Não repete relatório comum: cruza o que só este painel tem junto — banco (extrato), maquininha (Fiserv),
 * Controle Celular (contas e vendas), financeiras (DIMO), caixa das lojas — para mostrar o que ninguém enxerga:
 *   1. Leitura do mês (frases automáticas com o que mais importa)
 *   2. Dinheiro que precisa de explicação (vazamentos)
 *   3. Quanto custa receber (taxas, prazo, dinheiro na rua, simulação crédito → PIX)
 *   4. Resultado por loja (vendas − taxas − despesas da loja − parte das despesas centrais)
 *   5. Caixa dos próximos 30 dias (saldo + o que vai entrar − contas a pagar)
 *   6. Despesas que mudaram (mesmo período dos meses anteriores)
 *   7. Índice de controle por loja (organização de cada loja)
 * Nenhum dado real fica neste arquivo (o repositório é público): tudo vem do banco de dados do painel. */
(function (raiz) {
'use strict';
const $q = s => document.querySelector(s);
const X = () => raiz.ExtratoNucleo, EX = () => raiz.EX, B = () => raiz.exBase;
const cent = v => Math.round((+v || 0) * 100) / 100;
const R = v => brl(cent(v));
const pc = (a, b, casas = 1) => b ? (a / b * 100).toFixed(casas).replace('.', ',') + '%' : '—';
const semAc = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
const dmy = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
const ymd = t => { t = String(t || '').trim(); const m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : ''; };
const mais = (d, n) => X().maisDias(d, n);
const NAO_DESPESA = new Set(['INVESTIMENTOS', 'MOVIMENTACOES FINANCEIRAS', 'DEPOSITO EM CONTA']);
const ehCompra = c => semAc(c.cat) === 'COMPRAS';
const ehDespesa = c => !NAO_DESPESA.has(semAc(c.mae));
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = m => MESES[+m.slice(5, 7) - 1] + ' de ' + m.slice(0, 4);

/** Nome de loja igual em todas as fontes (o sistema escreve MANOEL BARATA BELÉM; a maquininha, Belém). */
function loja(t) {
    const n = semAc(t);
    if (!n) return '';
    if (n.includes('BARATA') || n === 'BELEM') return 'Belém';
    const l = lojasNomes.find(x => semAc(x) === n);
    return l || (n.includes('MATRIZ') ? 'Matriz' : '');
}
const linhasAba = n => (typeof T === 'function' && D ? T(n) : []).slice(1).filter(r => r && r.length && !/TOTAL/i.test(String(r[0]) + String(r[1])));

// ===================== DADOS =====================
async function juntar() {
    const b = B(); await b.carregarBase();
    const ex = EX(), hoje = sdHoje(), ate = b.ultimaData() || hoje;
    const a1 = linhasAba(1), a2 = linhasAba(2), a3 = linhasAba(3), a5 = linhasAba(5);
    const datasVenda = a1.map(r => ymd(r[0])).filter(Boolean).sort();
    const mes = (datasVenda[datasVenda.length - 1] || hoje).slice(0, 7);
    const ini = mes + '-01', fimVendas = datasVenda[datasVenda.length - 1] || hoje;
    // extrato: do mês e dos 3 anteriores, se existirem
    const meses = b.mesesEntre(mais(ini, -95), ate).filter(m => ex.lista.includes(m));
    await b.garantirMeses(meses);
    const banco = b.linhasEntre(meses.length ? meses[0] + '-01' : ini, ate);
    // DIMO venda a venda
    let dimo = null;
    try {
        const d = await b.dadosDimo();
        const ds = d.dimo.map(x => x.a).concat(d.cc.map(x => x.data)).sort();
        if (ds.length) dimo = X().conferirDimo(d.dimo, d.cc, b.linhasEntre(ds[0], ate || ds[0]), hoje, ate, d.ccAte);
    } catch (e) { console.warn('relatórios: dimo', e); }
    let conf = null;
    try { conf = b.conferencia(ini, ate); } catch (e) { console.warn('relatórios: conferência', e); }
    return { hoje, ate, mes, ini, fimVendas, a1, a2, a3, a5, banco, contas: ex.contas || [], contasInfo: ex.contasInfo, entradas: ex.entradas || [], dimo, conf };
}

// ===================== 2. DINHEIRO QUE PRECISA DE EXPLICAÇÃO =====================
function vazamentos(z) {
    const itens = [], porLoja = {};
    const L = n => porLoja[n] = porLoja[n] || { difDias: new Set(), difValor: 0, dep: 0, depValor: 0, dimoDif: 0, pix: 0, pixValor: 0 };
    // maquininha × sistema (o que não foi justificado na Visão Geral)
    let maq = 0, nMaq = 0;
    z.a1.forEach(r => {
        const d = ymd(r[0]), lj = r[1];
        [['CREDITO', 4], ['DEBITO', 7], ['PIX', 10]].forEach(([mod, i]) => {
            const dif = N(r[i]); if (Math.abs(dif) < 1) return;
            const ef = typeof difEf === 'function' ? difEf(lj, d, mod, dif).ef : dif;
            if (Math.abs(ef) < 1) return;
            maq += Math.abs(ef); nMaq++; const o = L(loja(lj) || lj); o.difDias.add(d); o.difValor += Math.abs(ef);
        });
    });
    if (nMaq) itens.push({ t: 'Maquininha × sistema sem justificativa', v: maq, n: nMaq, onde: 'Visão Geral', dica: 'venda passada na máquina e não lançada no sistema (ou o contrário)' });
    // conciliação com o extrato: o banco pagou menos do que a maquininha devia pagar
    let conc = 0, nConc = 0;
    z.a2.forEach(r => [3, 6, 9].forEach(i => { const v = N(r[i]); if (v < -1) { conc -= v; nConc++; } }));
    if (nConc) itens.push({ t: 'Cartão/PIX que caiu a menos no banco', v: conc, n: nConc, onde: 'Visão Geral › Conciliação', dica: 'a Fiserv pagou menos que o esperado' });
    // DIMO
    if (z.dimo && z.dimo.total.atrasado) itens.push({ t: 'DIMO que já devia ter caído', v: z.dimo.total.atrasado, n: z.dimo.total.nAtrasado, onde: 'Painel Financeiro › Controle DIMO', dica: 'cobrar a DIMO' });
    if (z.dimo) z.dimo.itens.filter(x => x.difSistema || x.origem === 'dimo').forEach(x => { L(loja(x.loja) || x.loja).dimoDif++; });
    // PIX lançados que não caíram
    if (z.conf) {
        const nr = z.conf.pix.naoRecebidos.filter(x => !x.justificado);
        if (nr.length) itens.push({ t: 'PIX lançados que não caíram no banco', v: nr.reduce((t, x) => t + N(x.p.valor), 0), n: nr.length, onde: 'Lançamentos Manuais', dica: 'PIX registrado na loja sem o dinheiro na conta' });
        nr.forEach(x => { const o = L(loja(x.p.loja) || x.p.loja); o.pix++; o.pixValor += N(x.p.valor); });
        const f = z.conf.saidas.faltam;
        if (f.length) itens.push({ t: 'Saídas do banco sem lançamento no sistema', v: f.reduce((t, l) => t - l.v, 0), n: f.length, onde: 'Saídas › Não localizadas', dica: 'despesa paga e fora do controle' });
    }
    // dinheiro do caixa que precisava ser depositado e não achei o depósito
    const deps = (typeof depositos !== 'undefined' ? depositos : []).map(x => ({ ...x, usado: false }));
    let dep = 0, nDep = 0;
    z.a5.forEach(r => {
        if (semAc(r[2]) !== 'SIM') return;
        const d = ymd(r[0]), lj = loja(r[1]) || r[1], v = N(r[3]);
        if (!d || v <= 0 || d > mais(z.hoje, -3)) return;   // ainda dá tempo de depositar
        const ok = deps.find(x => !x.usado && loja(x.loja) === lj && x.data >= d && x.data <= mais(d, 7));
        if (ok) { ok.usado = true; return; }
        dep += v; nDep++; const o = L(lj); o.dep++; o.depValor += v;
    });
    if (nDep) itens.push({ t: 'Dinheiro do caixa sem depósito registrado', v: dep, n: nDep, onde: 'Fluxo de Caixa', dica: 'conferir com a loja se o depósito foi feito' });
    // Claro
    try {
        const c = X().claroPrevisoes(z.banco, z.entradas, z.hoje);
        if (c.total.atrasado) itens.push({ t: 'Comissões da Claro que não caíram', v: c.total.atrasado, n: c.prev.filter(p => p.situacao === 'atrasado').length, onde: 'Extrato › Comissões Claro', dica: 'cobrar a Claro' });
    } catch (e) { /* sem previsões ainda */ }
    itens.sort((a, b) => b.v - a.v);
    return { itens, total: cent(itens.reduce((t, x) => t + x.v, 0)), porLoja };
}

// ===================== 3. QUANTO CUSTA RECEBER =====================
function custoReceber(z) {
    const mod = {}, band = {}, porLoja = {};
    let bruto = 0, taxa = 0, prazoPeso = 0, naRua = 0, naRuaDias = {};
    z.a3.forEach(r => {
        const lj = loja(r[0]) || r[0], dv = ymd(r[1]), dp = ymd(r[3]), m = String(r[4] || '—'), b = String(r[5] || '—');
        const vb = N(r[6]), vl = N(r[7]), tx = N(r[8]) || cent(vb - vl);
        if (!(vb > 0)) return;
        bruto += vb; taxa += tx;
        const add = (o, k) => { o[k] = o[k] || { bruto: 0, taxa: 0, n: 0, prazo: 0 }; o[k].bruto += vb; o[k].taxa += tx; o[k].n++; if (dv && dp) o[k].prazo += vb * (Date.parse(dp) - Date.parse(dv)) / 864e5; };
        add(mod, m); add(band, m + ' · ' + b); add(porLoja, lj);
        if (dv && dp) prazoPeso += vb * (Date.parse(dp) - Date.parse(dv)) / 864e5;
        if (dp && dp > z.ate) { naRua += vl; naRuaDias[dp] = (naRuaDias[dp] || 0) + vl; }
    });
    const dias = Math.max(1, (Date.parse(z.fimVendas) - Date.parse(z.ini)) / 864e5 + 1), fator = 30 / dias;
    // crédito = tudo que não é PIX nem débito (à vista e parcelado juntos)
    const credL = Object.entries(mod).filter(([k]) => !/PIX|DEB/.test(semAc(k)));
    const cred = credL.length ? ['crédito', credL.reduce((o, [, v]) => ({ bruto: o.bruto + v.bruto, taxa: o.taxa + v.taxa }), { bruto: 0, taxa: 0 })] : null;
    const pix = Object.entries(mod).find(([k]) => /PIX/.test(semAc(k))), deb = Object.entries(mod).find(([k]) => /DEB/.test(semAc(k)));
    const taxaDe = e => e && e[1].bruto ? e[1].taxa / e[1].bruto : 0;
    const alvo = pix || deb;   // o meio mais barato que existe nos dados
    const economia10 = cred && alvo ? cent(cred[1].bruto * 0.10 * (taxaDe(cred) - taxaDe(alvo)) * fator) : 0;
    return { bruto, taxa, prazo: bruto ? prazoPeso / bruto : 0, naRua, naRuaDias, mod, band, porLoja, fator, taxaMes: cent(taxa * fator), taxaAno: cent(taxa * fator * 12), economia10, alvo: alvo && alvo[0] };
}

// ===================== 4. RESULTADO POR LOJA =====================
function resultadoLojas(z, cr) {
    const lojas = {}; lojasNomes.forEach(n => { lojas[n] = { loja: n, maq: 0, dinheiro: 0, dimo: 0, receita: 0, taxa: 0, diretas: 0, rateio: 0, porMae: {} }; });
    const L = n => lojas[n];
    z.a1.forEach(r => { const o = L(loja(r[1])); if (o) o.maq += N(r[2]) + N(r[5]) + N(r[8]); });
    z.a5.forEach(r => { const o = L(loja(r[1])); if (o && ymd(r[0]).startsWith(z.mes)) o.dinheiro += N(r[3]); });
    if (z.dimo) z.dimo.itens.forEach(x => { const o = L(loja(x.loja)); if (o && x.data.startsWith(z.mes) && x.origem !== 'sistema' && x.origem !== 'antigo') o.dimo += x.v; });
    Object.entries(cr.porLoja).forEach(([n, v]) => { const o = L(n); if (o) o.taxa += v.taxa; });
    // despesas pagas no mês até o último dia de vendas (mesmo período das vendas)
    const pagas = z.contas.filter(c => c.pago && c.pago >= z.ini && c.pago <= z.fimVendas && ehDespesa(c));
    let central = 0, compras = 0;
    pagas.forEach(c => {
        const v = N(c.vpago) || N(c.valor);
        if (ehCompra(c)) { compras += v; return; }
        const o = !+c.rat && L(loja(c.local));
        if (o) { o.diretas += v; o.porMae[c.mae] = (o.porMae[c.mae] || 0) + v; } else central += v;
    });
    const lista = Object.values(lojas).map(o => { o.receita = o.maq + o.dinheiro + o.dimo; return o; }).filter(o => o.receita > 0 || o.diretas > 0);
    const totRec = lista.reduce((t, o) => t + o.receita, 0);
    lista.forEach(o => { o.rateio = totRec ? central * o.receita / totRec : 0; o.resultado = o.receita - o.taxa - o.diretas - o.rateio; o.margem = o.receita ? o.resultado / o.receita : 0; o.custo100 = o.receita ? (o.taxa + o.diretas + o.rateio) / o.receita * 100 : 0; });
    lista.sort((a, b) => b.resultado - a.resultado);
    return { lista, central, compras, totRec };
}

// ===================== 5. CAIXA DOS PRÓXIMOS 30 DIAS =====================
function caixa30(z, cr) {
    const ult = X().cronologico(z.banco).filter(l => l.s !== null && l.s !== undefined);
    const saldo = ult.length ? ult[ult.length - 1].s : null;
    // só até onde o robô leu as contas do sistema (depois disso não há contas a pagar conhecidas)
    const ini = z.ate, fim = [mais(ini, 30), (z.contasInfo && z.contasInfo.ate) || mais(ini, 30)].sort()[0], dia = {};
    const D0 = d => dia[d] = dia[d] || { ent: 0, sai: 0, itens: [] };
    Object.entries(cr.naRuaDias).forEach(([d, v]) => { if (d <= fim) D0(d).ent += v; });
    let dimoAtras = 0;
    if (z.dimo) z.dimo.itens.forEach(x => { if (x.situacao === 'areceber' && x.prev > ini && x.prev <= fim) D0(x.prev).ent += x.v; if (x.situacao === 'atrasado') dimoAtras += x.v; });
    try { X().claroPrevisoes(z.banco, z.entradas, z.hoje).prev.forEach(p => { if (p.situacao === 'aberto' && p.venc > ini && p.venc <= fim) D0(p.venc).ent += p.v; }); } catch (e) { /* sem previsões */ }
    let vencidas = 0, nVenc = 0; const grandes = [];
    z.contas.forEach(c => {
        if (c.pago || !/SANTANDER/i.test(c.conta || '') || !c.venc) return;
        const v = N(c.valor);
        if (c.venc <= ini) { if (c.venc >= mais(ini, -30)) { vencidas += v; nVenc++; } return; }
        if (c.venc > fim) return;
        D0(c.venc).sai += v; grandes.push({ d: c.venc, h: c.hist, v, cat: c.cat });
    });
    // vendas novas no ritmo dos últimos 30 dias: o que entrou no banco por vendas (maquininha, PIX, depósitos, financeiras), por dia útil
    const VENDA = new Set(['maquininha', 'pix_fiserv', 'pix', 'deposito', 'dimo', 'parcelex']);
    const base = z.banco.filter(l => l.v > 0 && l.d > mais(ini, -30) && l.d <= ini && VENDA.has(X().tipo(l)));
    let uteis = 0; for (let d = mais(ini, -29); d <= ini; d = mais(d, 1)) if (X().util(d)) uteis++;
    const porDiaUtil = uteis ? base.reduce((t, l) => t + l.v, 0) / uteis : 0;
    // a entrada de vendas já feitas (cartão a cair) também está dentro desse ritmo: para não contar duas vezes, só soma o ritmo depois que o "já vendido" acabar
    const fimJaVendido = Object.keys(cr.naRuaDias).sort().pop() || ini;
    const curva = []; let s = saldo || 0, sv = saldo || 0, min = null, minV = null, vendasNovas = 0;
    for (let d = mais(ini, 1); d <= fim; d = mais(d, 1)) {
        const x = dia[d] || { ent: 0, sai: 0 }; s += x.ent - x.sai;
        const nova = X().util(d) && d > fimJaVendido ? porDiaUtil : 0; vendasNovas += nova; sv += x.ent - x.sai + nova;
        curva.push({ d, s: sv, s0: s, ent: x.ent, sai: x.sai });
        if (!min || s < min.s) min = { d, s };
        if (!minV || sv < minV.s) minV = { d, s: sv };
    }
    grandes.sort((a, b) => b.v - a.v);
    const ent = curva.reduce((t, x) => t + x.ent, 0), sai = curva.reduce((t, x) => t + x.sai, 0);
    return { saldo, ini, fim, curva, min, minV, ent, sai, vencidas, nVenc, dimoAtras, porDiaUtil, vendasNovas, grandes: grandes.slice(0, 6) };
}

// ===================== 6. DESPESAS QUE MUDARAM =====================
function despesasMudaram(z) {
    const diaCorte = +z.fimVendas.slice(8, 10);
    const mesesAnt = [1, 2, 3].map(k => { const d = new Date(Date.parse(z.ini + 'T12:00:00Z')); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); });
    const noPeriodo = (c, m) => c.pago && c.pago.startsWith(m) && +c.pago.slice(8, 10) <= diaCorte;
    const somaCat = m => { const o = {}; z.contas.forEach(c => { if (!noPeriodo(c, m) || !ehDespesa(c)) return; const k = c.cat || c.mae || '—'; o[k] = (o[k] || 0) + (N(c.vpago) || N(c.valor)); }); return o; };
    const atual = somaCat(z.mes), ants = mesesAnt.map(somaCat).filter(o => Object.keys(o).length);
    if (!ants.length) return null;
    const cats = new Set(Object.keys(atual).concat(...ants.map(Object.keys)));
    const linhas = [...cats].map(k => { const media = ants.reduce((t, o) => t + (o[k] || 0), 0) / ants.length, v = atual[k] || 0; return { k, v, media, dif: v - media, pct: media ? (v - media) / media : null }; });
    const tot = linhas.reduce((t, x) => t + x.v, 0), totMed = linhas.reduce((t, x) => t + x.media, 0);
    const relevantes = linhas.filter(x => Math.abs(x.dif) >= 300);
    return { diaCorte, nMeses: ants.length, tot, totMed, subiram: relevantes.filter(x => x.dif > 0).sort((a, b) => b.dif - a.dif).slice(0, 8), cairam: relevantes.filter(x => x.dif < 0).sort((a, b) => a.dif - b.dif).slice(0, 5) };
}

// ===================== 7. ÍNDICE DE CONTROLE POR LOJA =====================
function indiceControle(vz) {
    return lojasNomes.map(n => {
        const o = vz.porLoja[n] || { difDias: new Set(), difValor: 0, dep: 0, depValor: 0, dimoDif: 0, pix: 0, pixValor: 0 };
        const pontos = Math.max(0, 100 - o.difDias.size * 4 - o.dep * 10 - o.dimoDif * 5 - o.pix * 3);
        return { loja: n, pontos, ...o, difDias: o.difDias.size };
    }).sort((a, b) => b.pontos - a.pontos);
}

// ===================== TELA =====================
const card = (id, titulo, explica, corpo) => `<section class="card rl-card" id="${id}"><h3>${titulo}</h3><p class="robo-meta">${explica}</p>${corpo}</section>`;
const kpi = (rot, val, sub, cls = '') => `<div><small>${rot}</small><b class="${cls}">${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
const leitura = t => `<p class="rl-leitura">💡 ${t}</p>`;

function svgCurva(curva, min) {
    if (!curva.length) return '';
    const W = 640, H = 120, ss = curva.map(x => x.s).concat(curva.map(x => x.s0)), lo = Math.min(0, ...ss), hi = Math.max(...ss), k = hi - lo || 1;
    const px = i => (i / Math.max(1, curva.length - 1)) * (W - 10) + 5, py = v => H - 8 - (v - lo) / k * (H - 16);
    const pts = curva.map((x, i) => `${px(i).toFixed(1)},${py(x.s).toFixed(1)}`).join(' ');
    const im = curva.findIndex(x => x.d === min.d);
    return `<svg class="rl-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Saldo previsto dia a dia">
        ${lo < 0 ? `<line x1="0" x2="${W}" y1="${py(0)}" y2="${py(0)}" stroke="var(--ba)" stroke-dasharray="4 4" stroke-width="1"/>` : ''}
        <polyline points="${curva.map((x, i) => `${px(i).toFixed(1)},${py(x.s0).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--mu)" stroke-width="1.5" stroke-dasharray="5 4"/>
        <polyline points="${pts}" fill="none" stroke="var(--pri, #2563eb)" stroke-width="2.5"/>
        <circle cx="${px(im)}" cy="${py(min.s)}" r="5" fill="var(--ba)"/></svg>
        <div class="rl-eixo"><span>━ com vendas no ritmo atual</span><span>┅ só o que já foi vendido</span></div>
        <div class="rl-eixo"><span>${dmy(curva[0].d).slice(0, 5)}</span><span>${dmy(curva[curva.length - 1].d).slice(0, 5)}</span></div>`;
}

async function renderRelatorios() {
    const box = $q('#rlConteudo'); if (!box) return;
    if (!sb) { box.innerHTML = '<p class="robo-meta">Entre na sua conta para ver os relatórios.</p>'; return; }
    if (!D || !D.tabs) { box.innerHTML = '<p class="robo-meta">Carregando as planilhas do mês…</p>'; return; }
    box.innerHTML = '<p class="robo-meta">Cruzando banco, maquininha, sistema e financeiras…</p>';
    let z; try { z = await juntar(); } catch (e) { box.innerHTML = '<p class="robo-meta">Não consegui juntar os dados: ' + esc(e.message) + '</p>'; return; }
    const vz = vazamentos(z), cr = custoReceber(z), rl = resultadoLojas(z, cr), cx = caixa30(z, cr), dm = despesasMudaram(z), ic = indiceControle(vz);
    $q('#rlPeriodo').textContent = `Vendas de ${dmy(z.ini)} a ${dmy(z.fimVendas)} · banco até ${dmy(z.ate)} · contas do sistema lidas em ${z.contasInfo && z.contasInfo.em ? dataHoraRobo(z.contasInfo.em) : '—'}`;

    // 1. leitura do mês
    const frases = [];
    if (vz.total > 0) frases.push(`<b>${R(vz.total)}</b> precisam de explicação: ${vz.itens.slice(0, 2).map(x => x.t.toLowerCase() + ' (' + R(x.v) + ')').join(' e ')}.`);
    if (cr.bruto) frases.push(`A cada <b>R$ 100</b> vendidos na maquininha, <b>${brl(cr.taxa / cr.bruto * 100)}</b> ficam de taxa. No ritmo do mês, são <b>${R(cr.taxaAno)}</b> por ano.`);
    if (cr.economia10 > 0) frases.push(`Se só 10% das vendas no crédito virassem ${esc(cr.alvo)}, a empresa economizaria cerca de <b>${R(cr.economia10)}</b> por mês.`);
    if (rl.lista.length > 1) {
        const a = rl.lista[0], b = rl.lista[rl.lista.length - 1], neg = rl.lista.filter(o => o.resultado < 0);
        if (a.resultado > 0) frases.push(`<b>${esc(a.loja)}</b> é a loja que mais deixa resultado (${R(a.resultado)}, ${pc(a.resultado, a.receita)} do que vende). ${neg.length ? `<b>${neg.length}</b> loja(s) não cobrem as próprias despesas, e <b>${esc(b.loja)}</b> é a que mais consome (${R(b.resultado)}).` : 'Todas as lojas cobrem as próprias despesas.'}`);
        else frases.push(`Até agora no mês, nenhuma loja cobriu as próprias despesas com o que vendeu. A que chega mais perto é <b>${esc(a.loja)}</b>.`);
    }
    if (cx.minV && cx.saldo !== null) frases.push(`Nos próximos 30 dias, o caixa fica mais apertado em <b>${dmy(cx.minV.d)}</b>: saldo previsto de <b>${R(cx.minV.s)}</b> na conta corrente${cx.minV.s < 0 ? ' — será preciso resgatar da aplicação, antecipar recebimentos ou adiar contas' : ''}.`);
    if (dm && dm.subiram.length) { const x = dm.subiram[0]; frases.push(`A despesa que mais cresceu foi <b>${esc(x.k)}</b>: ${R(x.v)} até o dia ${dm.diaCorte}, contra ${R(x.media)} na média dos meses anteriores no mesmo período.`); }
    if (cr.naRua) frases.push(`Há <b>${R(cr.naRua + (z.dimo ? z.dimo.total.areceber + z.dimo.total.atrasado : 0))}</b> vendidos e ainda não recebidos (cartão e DIMO): é o capital de giro que está "na rua".`);

    const html = [];
    html.push(card('rlLeitura', '🧭 Leitura do mês', 'O que os números do painel estão dizendo, em poucas frases. Ideal para levar ao chefe.', frases.length ? '<ul class="rl-frases">' + frases.map(f => `<li>${f}</li>`).join('') + '</ul>' : '<p class="robo-meta">Ainda não há dados suficientes.</p>'));

    html.push(card('rlVaz', '🚨 Dinheiro que precisa de explicação', 'Cruzamento de tudo: o que a loja vendeu, o que o sistema tem, o que o banco recebeu e o que foi pago. Cada linha é dinheiro que não fecha.',
        vz.itens.length ? `<div class="ex-cards">${kpi('Total para explicar', R(vz.total), vz.itens.length + ' tipo(s) de diferença', 'ba')}</div>
        <div class="wrap"><table class="ex-tab"><thead><tr><th>O quê</th><th class="num">Valor</th><th class="num">Casos</th><th>Onde resolver</th></tr></thead><tbody>${vz.itens.map(x => `<tr><td>${esc(x.t)}<br><small>${esc(x.dica)}</small></td><td class="num ba">${R(x.v)}</td><td class="num">${x.n}</td><td><small>${esc(x.onde)}</small></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="ok">✅ Nada sem explicação no período.</p>'));

    const linhasMod = Object.entries(cr.mod).sort((a, b) => b[1].bruto - a[1].bruto);
    html.push(card('rlCusto', '💳 Quanto custa receber', 'Taxas que a maquininha fica, quantos dias o dinheiro demora para cair e quanto está vendido e ainda não recebido.',
        cr.bruto ? `<div class="ex-cards">${kpi('Taxas no mês', R(cr.taxa), pc(cr.taxa, cr.bruto, 2) + ' do vendido na máquina', 'ba')}${kpi('Projeção em 12 meses', R(cr.taxaAno), 'no ritmo atual')}${kpi('Prazo médio para cair', cr.prazo.toFixed(1).replace('.', ',') + ' dias', 'ponderado pelo valor')}${kpi('Cartão vendido e não recebido', R(cr.naRua), 'cai depois de ' + dmy(z.ate))}</div>
        <div class="wrap"><table class="ex-tab"><thead><tr><th>Modalidade</th><th class="num">Vendido</th><th class="num">Taxa</th><th class="num">Taxa efetiva</th><th class="num">Prazo médio</th></tr></thead><tbody>${linhasMod.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${R(v.bruto)}</td><td class="num ba">${R(v.taxa)}</td><td class="num">${pc(v.taxa, v.bruto, 2)}</td><td class="num">${(v.prazo / v.bruto).toFixed(1).replace('.', ',')} dias</td></tr>`).join('')}</tbody></table></div>
        <details class="ex-dias"><summary>Por bandeira e por loja</summary><div class="grid two"><div class="wrap"><table class="ex-tab"><thead><tr><th>Bandeira</th><th class="num">Taxa efetiva</th><th class="num">Taxa paga</th></tr></thead><tbody>${Object.entries(cr.band).sort((a, b) => b[1].taxa - a[1].taxa).slice(0, 12).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${pc(v.taxa, v.bruto, 2)}</td><td class="num">${R(v.taxa)}</td></tr>`).join('')}</tbody></table></div>
        <div class="wrap"><table class="ex-tab"><thead><tr><th>Loja</th><th class="num">Taxa efetiva</th><th class="num">Taxa paga</th></tr></thead><tbody>${Object.entries(cr.porLoja).sort((a, b) => b[1].taxa / b[1].bruto - a[1].taxa / a[1].bruto).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${pc(v.taxa, v.bruto, 2)}</td><td class="num">${R(v.taxa)}</td></tr>`).join('')}</tbody></table></div></div></details>
        ${cr.economia10 > 0 ? leitura(`Cada 10% das vendas no crédito que virarem ${esc(cr.alvo)} economizam cerca de ${R(cr.economia10)} por mês (${R(cr.economia10 * 12)} por ano). Um desconto pequeno no ${esc(cr.alvo)} pode se pagar sozinho.`) : ''}`
        : '<p class="robo-meta">Sem vendas da maquininha no mês.</p>'));

    html.push(card('rlLojas', '🏬 Resultado por loja', `Quanto cada loja vende (maquininha, dinheiro e DIMO) menos as taxas, as despesas da própria loja e uma parte das despesas centrais (rateadas pelo tamanho das vendas). Período: ${dmy(z.ini)} a ${dmy(z.fimVendas)}.`,
        rl.lista.length ? `<div class="wrap"><table class="ex-tab"><thead><tr><th>Loja</th><th class="num">Vendas</th><th class="num">Taxas</th><th class="num">Despesas da loja</th><th class="num">Parte central</th><th class="num">Resultado</th><th class="num">Margem</th><th class="num">Custo a cada R$ 100</th></tr></thead><tbody>${rl.lista.map(o => `<tr>
            <td>${esc(o.loja)}</td><td class="num">${R(o.receita)}</td><td class="num">${R(o.taxa)}</td><td class="num">${R(o.diretas)}</td><td class="num">${R(o.rateio)}</td>
            <td class="num ${o.resultado >= 0 ? 'ok' : 'ba'}"><b>${R(o.resultado)}</b></td><td class="num">${pc(o.resultado, o.receita)}</td><td class="num">${brl(o.custo100)}</td></tr>`).join('')}</tbody></table></div>
        <p class="robo-meta">Despesas centrais rateadas: ${R(rl.central)}. Compras de mercadoria no período: ${R(rl.compras)} (ficam fora, porque viram estoque). É resultado de caixa, não lucro contábil: mostra quem sustenta e quem consome.</p>`
        : '<p class="robo-meta">Sem vendas no mês.</p>'));

    html.push(card('rlCaixa', `📈 Caixa até ${dmy(cx.fim)}`, 'Saldo de hoje na conta + o que já está vendido para cair (cartão, DIMO, Claro) + vendas novas no ritmo dos últimos 30 dias − as contas a pagar lançadas no sistema. A linha tracejada é o cenário sem nenhuma venda nova.',
        cx.saldo === null ? '<p class="robo-meta">Suba o extrato do banco para saber o saldo de hoje.</p>' :
        `<div class="ex-cards">${kpi('Saldo hoje na conta', R(cx.saldo), dmy(cx.ini) + ' · sem o dinheiro aplicado')}${kpi('Vai entrar', R(cx.ent + cx.vendasNovas), R(cx.ent) + ' já vendido + ' + R(cx.vendasNovas) + ' de vendas novas', 'ok')}${kpi('Vai sair', R(cx.sai), 'contas a pagar do sistema', 'ba')}${kpi('Ponto mais baixo', R(cx.minV.s), dmy(cx.minV.d), cx.minV.s < 0 ? 'ba' : '')}</div>
        <p class="robo-meta">Vendas novas: ${R(cx.porDiaUtil)} por dia útil, a média do que entrou no banco por vendas nos últimos 30 dias.</p>
        ${svgCurva(cx.curva, cx.minV)}
        ${cx.minV.s < 0 ? leitura(`Pelas contas lançadas no sistema, a conta corrente precisaria de ${R(-cx.minV.s)} além do que entra até ${dmy(cx.minV.d)}: é o valor a resgatar da aplicação, antecipar ou renegociar.`) : ''}
        ${cx.nVenc ? leitura(`${cx.nVenc} conta(s) com vencimento nos últimos 30 dias aparecem em aberto no sistema (${R(cx.vencidas)}): ou falta dar baixa no sistema, ou estão atrasadas. Dar baixa deixa esta previsão mais certa.`) : ''}
        ${cx.dimoAtras ? `<p class="robo-meta">Fora da curva: ${R(cx.dimoAtras)} da DIMO atrasados (entram quando a DIMO pagar).</p>` : ''}
        ${cx.grandes.length ? `<details class="ex-dias"><summary>Maiores contas a pagar</summary><table class="ex-tab"><tbody>${cx.grandes.map(g => `<tr><td>${dmy(g.d)}</td><td>${esc(g.h)}<br><small>${esc(g.cat)}</small></td><td class="num ba">${R(g.v)}</td></tr>`).join('')}</tbody></table></details>` : ''}`));

    html.push(card('rlDesp', '📊 Despesas que mudaram', dm ? `Comparação justa: do dia 1 ao dia ${dm.diaCorte} deste mês × o mesmo período, na média dos ${dm.nMeses} mês(es) anteriores.` : 'Compara as despesas com os meses anteriores.',
        !dm ? '<p class="robo-meta">Ainda não há meses anteriores lidos do sistema.</p>' :
        `<div class="ex-cards">${kpi('Despesas no período', R(dm.tot), 'inclui compras de estoque')}${kpi('Média dos meses anteriores', R(dm.totMed), 'mesmo período')}${kpi('Variação', pc(dm.tot - dm.totMed, dm.totMed), dm.tot > dm.totMed ? 'gastando mais' : 'gastando menos', dm.tot > dm.totMed ? 'ba' : 'ok')}</div>
        <div class="grid two"><div class="wrap"><h4>Subiram</h4><table class="ex-tab"><tbody>${dm.subiram.map(x => `<tr><td>${esc(x.k)}</td><td class="num ba">+${R(x.dif)}</td><td class="num"><small>${x.pct === null ? 'nova' : '+' + pc(x.dif, x.media, 0)}</small></td></tr>`).join('') || '<tr><td>—</td></tr>'}</tbody></table></div>
        <div class="wrap"><h4>Caíram</h4><table class="ex-tab"><tbody>${dm.cairam.map(x => `<tr><td>${esc(x.k)}</td><td class="num ok">${R(x.dif)}</td><td class="num"><small>${pc(x.dif, x.media, 0)}</small></td></tr>`).join('') || '<tr><td>—</td></tr>'}</tbody></table></div></div>`));

    html.push(card('rlIndice', '🎯 Índice de controle por loja', 'Quanto cada loja está organizada: perde pontos por dia com diferença maquininha × sistema, depósito sem registro, venda DIMO lançada errada e PIX que não caiu. Serve para conversar com os gerentes com números.',
        `<div class="wrap"><table class="ex-tab"><thead><tr><th>Loja</th><th class="num">Nota</th><th class="num">Dias com diferença</th><th class="num">Depósitos sem registro</th><th class="num">DIMO com erro</th><th class="num">PIX que não caiu</th></tr></thead><tbody>${ic.map(o => `<tr>
            <td>${esc(o.loja)}</td><td class="num"><b class="${o.pontos >= 80 ? 'ok' : o.pontos >= 50 ? '' : 'ba'}">${o.pontos}</b></td><td class="num">${o.difDias || '—'}${o.difValor ? `<br><small>${R(o.difValor)}</small>` : ''}</td>
            <td class="num">${o.dep || '—'}${o.depValor ? `<br><small>${R(o.depValor)}</small>` : ''}</td><td class="num">${o.dimoDif || '—'}</td><td class="num">${o.pix || '—'}${o.pixValor ? `<br><small>${R(o.pixValor)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>`));

    box.innerHTML = html.join('');
    RL.ultimo = { z, vz, cr, rl, cx, dm, ic, frases };
}
const RL = raiz.RL = { ultimo: null };
raiz.renderRelatorios = renderRelatorios;
// a aba Previsão reaproveita a junção dos dados (saldo do banco, cartão a cair, DIMO)
raiz.rlNucleo = { juntar, custoReceber, loja };
raiz.rlCopiarResumo = async () => {
    const u = RL.ultimo; if (!u) return;
    const txt = `*Leitura do mês — ${nomeMes(u.z.mes)}*\n\n` + u.frases.map(f => '• ' + f.replace(/<[^>]+>/g, '')).join('\n');
    try { await navigator.clipboard.writeText(txt); $q('#rlMsg').textContent = '✅ Resumo copiado. Cole no WhatsApp.'; } catch (e) { prompt('Copie o resumo:', txt); }
};
})(window);
