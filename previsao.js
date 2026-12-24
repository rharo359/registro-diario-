/* Aba Previsão (pedido do usuário em 23/12/2026).
 *
 * Usa o histórico lido do Controle Celular pelo robô de histórico (só leitura) — chave "previsao_base":
 *   vendas (mês × loja × tipo de produto, venda por dia, planos Claro, formas de pagamento, produtos campeões),
 *   despesas e outras entradas (mês × categoria), contas já lançadas para os próximos meses —
 * e junta com o banco (saldo de hoje), a maquininha (cartão a cair) e a DIMO, para mostrar:
 *   1. Quanto a empresa deve vender nos próximos 6 meses, por tipo (celular, garrafa, capinha…) e por loja/região
 *   2. Ativações Claro previstas e as outras receitas (comissões)
 *   3. Despesas previstas (folha, aluguel, impostos…): o que já está lançado + o que ainda vai ser lançado
 *   4. Calendário do caixa dia a dia: verde, amarelo ou vermelho conforme o limite que o usuário escolhe
 * Método (simples e explicável): média dos últimos 3 meses fechados (pesos 50/30/20), tirando o efeito da época do ano
 * (índice de cada mês calculado com os meses que existem) e com a tendência recente amortecida.
 * Nenhum dado real fica neste arquivo (o repositório é público). */
(function (raiz) {
'use strict';
const $q = s => document.querySelector(s);
const X = () => raiz.ExtratoNucleo;
const cent = v => Math.round((+v || 0) * 100) / 100;
const R = v => brl(cent(v));
const Rk = v => { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1e6 ? (a / 1e6).toFixed(1).replace('.', ',') + ' mi' : a >= 1e3 ? Math.round(a / 1e3) + ' mil' : Math.round(a)); };
const pc = (a, b, c = 0) => b ? (a / b * 100).toFixed(c).replace('.', ',') + '%' : '—';
const semAc = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
const dmy = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_L = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nm = ym => MESES[+ym.slice(5, 7) - 1] + '/' + ym.slice(2, 4);
const nmL = ym => MESES_L[+ym.slice(5, 7) - 1] + ' de ' + ym.slice(0, 4);
const ymAdd = (ym, k) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + k, 1)); return d.toISOString().slice(0, 7); };
const maisD = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const util = d => X() && X().util ? X().util(d) : ![0, 6].includes(new Date(d + 'T12:00:00Z').getUTCDay());
const proxUtil = d => { let x = d; for (let i = 0; i < 10 && !util(x); i++) x = maisD(x, 1); return x; };
const diasNoMes = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const soma = a => a.reduce((t, x) => t + (+x || 0), 0);
const card = (id, titulo, explica, corpo) => `<section class="card rl-card" id="${id}"><h3>${titulo}</h3><p class="robo-meta">${explica}</p>${corpo}</section>`;
const kpi = (rot, val, sub, cls = '') => `<div><small>${rot}</small><b class="${cls}">${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
const leitura = t => `<p class="rl-leitura">💡 ${t}</p>`;

// regiões (para somar as lojas por região)
const REGIAO = { 'Belém': 'Grande Belém', 'Icoaraci': 'Grande Belém', 'Castanhal': 'Nordeste paraense', 'Bragança': 'Nordeste paraense', 'Paragominas': 'Nordeste paraense',
    'Abaetetuba': 'Baixo Tocantins', 'Marabá': 'Sudeste paraense', 'Parauapebas': 'Sudeste paraense' };
const ORDEM_CAT = ['Celular', 'Garrafa/Copo', 'Capinha', 'Película', 'Fone', 'Cabo/Carregador', 'Eletrônicos/Outros acessórios', 'Chip', 'Serviços Claro', 'Outros'];
// o que não é despesa nem receita de verdade (dinheiro que só muda de lugar)
const TRANSF = /INVESTIMENTO|MOVIMENTA|DEPOSITO EM CONTA|TRANSFERENCIA|APLICAC|RESGATE|EMPRESTIMO ENTRE/;
// em Outras Entradas também há "VENDA DE APARELHO/CHIP/ACESSÓRIO": são as vendas das lojas, que já estão na previsão de vendas
const NAO_RECEITA_EXTRA = /^VENDA DE|AJUSTE DE CAIXA/;
const ehCompra = (mae, cat) => /^COMPRAS?\b/.test(semAc(cat)) || /COMPRA DE MERCADORIA/.test(semAc(cat));
// quando cada forma de pagamento vira dinheiro na conta (dias corridos depois da venda)
const PRAZO = { 'PIX': 0, 'Dinheiro': 1, 'Débito': 1, 'Crédito': 30, 'Financeira': 2, 'Prazo loja': 30, 'Outros': 1 };
const NAO_CAIXA = new Set(['Claro Troca']);

let BASE = null, ULT = null;
const PV = raiz.PV = { ultimo: null };

async function carregar(forcar) {
    if (BASE && !forcar) return BASE;
    const { data, error } = await sb.from('app_state').select('value').eq('key', 'previsao_base').maybeSingle();
    if (error) throw error;
    BASE = data && data.value; return BASE;
}

// ===================== MÉTODO =====================
/** Índice da época do ano por mês do calendário (1 = normal; 1,3 = vende 30% acima da média). Precisa de 12 meses. */
function indiceEpoca(serie, meses) {
    const idx = Array(12).fill(1);
    if (meses.length < 12) return { idx, ok: false };
    // Tira o crescimento da empresa antes de medir a época: cada mês é comparado com a
    // tendência (reta no log) de uma janela de 13 meses ao redor dele.
    const lg = meses.map(m => Math.log(Math.max(1, serie[m] || 0)));
    const rat = Array.from({ length: 12 }, () => []);
    meses.forEach((ym, i) => {
        const a = Math.max(0, Math.min(i - 6, meses.length - 13)), b = Math.min(meses.length, a + 13);
        const xs = [], ys = []; for (let k = a; k < b; k++) if (k !== i) { xs.push(k); ys.push(lg[k]); }
        const mx = soma(xs) / xs.length, my = soma(ys) / ys.length;
        const sxx = soma(xs.map(x => (x - mx) ** 2)), sl = sxx ? soma(xs.map((x, k) => (x - mx) * (ys[k] - my))) / sxx : 0;
        const tend = Math.exp(my + sl * (i - mx));
        if (tend > 0 && serie[ym] > 0) rat[+ym.slice(5, 7) - 1].push(serie[ym] / tend);
    });
    rat.forEach((r, m) => { if (r.length) idx[m] = 1 + (soma(r) / r.length - 1) * (r.length > 1 ? 0.7 : 0.5); });
    const med = soma(idx) / 12; for (let m = 0; m < 12; m++) idx[m] = Math.max(0.6, Math.min(1.6, idx[m] / med));
    return { idx, ok: true };
}
/** Previsão de uma série mensal: base (últimos 3 meses sem a época) × tendência amortecida × época do mês. */
function prever(serie, meses, idx, futuros) {
    const ep = ym => idx[+ym.slice(5, 7) - 1] || 1;
    const des = meses.map(m => (serie[m] || 0) / ep(m));
    const n = des.length; if (!n) return { base: 0, g: 0, cv: 0.3, prev: Object.fromEntries(futuros.map(f => [f, 0])) };
    const ult = des.slice(-3).reverse(), pesos = [0.5, 0.3, 0.2].slice(0, ult.length);
    const base = soma(ult.map((v, i) => v * pesos[i])) / soma(pesos);
    let g = 0;
    if (n >= 6) { const a = soma(des.slice(-3)) / 3, b = soma(des.slice(-6, -3)) / 3; if (a > 0 && b > 0) g = Math.max(-0.03, Math.min(0.03, (Math.pow(a / b, 1 / 3) - 1) * 0.5)); }
    const ult12 = des.slice(-12), mu = soma(ult12) / ult12.length;
    const cv = mu > 0 ? Math.sqrt(soma(ult12.map(v => (v - mu) ** 2)) / ult12.length) / mu : 0.3;
    const prev = {}; const ultimo = meses[n - 1];
    futuros.forEach(f => { let k = 0; for (let m = ultimo; m < f; m = ymAdd(m, 1)) k++; prev[f] = Math.max(0, base * Math.pow(1 + g, k) * ep(f)); });
    return { base, g, cv, prev };
}

// ===================== MONTAGEM =====================
function montar(B, z, op) {
    const hoje = sdHoje(), ymHoje = hoje.slice(0, 7), V = B.vendas || {};
    const todosMeses = Object.keys(V.cat || {}).sort();
    const totMes = ym => soma(Object.values(V.cat[ym] || {}).flatMap(c => Object.values(c).map(x => x[1])));
    const primeiro = todosMeses.find(ym => totMes(ym) > 1000) || todosMeses[0];
    const fechados = todosMeses.filter(ym => ym >= primeiro && ym < ymHoje);
    const futuros = Array.from({ length: 7 }, (_, k) => ymAdd(ymHoje, k));   // mês atual + 6
    const lojas = new Set(), cats = new Set();
    todosMeses.forEach(ym => Object.entries(V.cat[ym]).forEach(([l, cs]) => { lojas.add(l); Object.keys(cs).forEach(c => cats.add(c)); }));
    const listaCats = ORDEM_CAT.filter(c => cats.has(c)).concat([...cats].filter(c => !ORDEM_CAT.includes(c)));
    const listaLojas = [...lojas].filter(l => !/MATRIZ/i.test(l)).sort((a, b) => soma(fechados.slice(-3).map(m => soma(Object.values(V.cat[m]?.[b] || {}).map(x => x[1])))) - soma(fechados.slice(-3).map(m => soma(Object.values(V.cat[m]?.[a] || {}).map(x => x[1])))));
    const cenario = op.cenario === 'pess' ? -1 : op.cenario === 'otim' ? 1 : 0;

    // época do ano por tipo de produto (empresa toda) e geral
    const serieCat = (c, i = 1) => Object.fromEntries(fechados.map(m => [m, soma(Object.values(V.cat[m] || {}).map(l => (l[c] || [0, 0])[i]))]));
    const serieTot = Object.fromEntries(fechados.map(m => [m, totMes(m)]));
    const epTot = indiceEpoca(serieTot, fechados);
    const epCat = {}; listaCats.forEach(c => { const e = indiceEpoca(serieCat(c), fechados); epCat[c] = e.ok ? e.idx.map((v, i) => (v + epTot.idx[i]) / 2) : epTot.idx; });

    // previsão loja × tipo (valor e quantidade)
    const prevLC = {}; let cvTot = 0;
    listaLojas.forEach(l => listaCats.forEach(c => {
        const sv = Object.fromEntries(fechados.map(m => [m, (V.cat[m]?.[l]?.[c] || [0, 0])[1]])), sq = Object.fromEntries(fechados.map(m => [m, (V.cat[m]?.[l]?.[c] || [0, 0])[0]]));
        if (!soma(Object.values(sv)) && !soma(Object.values(sq))) return;
        prevLC[l + '|' + c] = { v: prever(sv, fechados, epCat[c], futuros), q: prever(sq, fechados, epCat[c], futuros) };
    }));
    const pt = prever(serieTot, fechados, epTot.idx, futuros); cvTot = pt.cv;
    const faixa = Math.max(0.06, Math.min(0.35, cvTot * 0.8)), fat = 1 + cenario * faixa;
    const pv = (l, c, ym, i = 'v') => (prevLC[l + '|' + c]?.[i].prev[ym] || 0) * fat;
    // mês atual: o que já vendeu + o previsto para os dias que faltam
    const jaVendido = (l, c, i = 1) => (V.cat[ymHoje]?.[l]?.[c] || [0, 0])[i];
    const diaHoje = +hoje.slice(8, 10), fracResto = Math.max(0, (diasNoMes(ymHoje) - diaHoje + 1) / diasNoMes(ymHoje));
    const valorMes = (l, c, ym, i = 'v') => ym === ymHoje ? Math.max(jaVendido(l, c, i === 'v' ? 1 : 0), jaVendido(l, c, i === 'v' ? 1 : 0) + pv(l, c, ym, i) * fracResto) : pv(l, c, ym, i);

    // ---- tabelas de receita
    const porCat = listaCats.map(c => ({ c, hist: fechados.map(m => serieCat(c)[m]), q: futuros.map(ym => soma(listaLojas.map(l => valorMes(l, c, ym, 'q')))), v: futuros.map(ym => soma(listaLojas.map(l => valorMes(l, c, ym)))) }));
    const porLoja = listaLojas.map(l => ({ l, r: REGIAO[l] || 'Outras', v: futuros.map(ym => soma(listaCats.map(c => valorMes(l, c, ym)))),
        u3: soma(fechados.slice(-3).map(m => soma(Object.values(V.cat[m]?.[l] || {}).map(x => x[1])))) / Math.max(1, Math.min(3, fechados.length)),
        aa: (() => { const m = ymAdd(fechados[fechados.length - 1] || ymHoje, -12), m2 = fechados[fechados.length - 1]; const a = soma(Object.values(V.cat[m]?.[l] || {}).map(x => x[1])), b = soma(Object.values(V.cat[m2]?.[l] || {}).map(x => x[1])); return a > 0 ? b / a - 1 : null; })(),
        g: (prevLC[l + '|Celular'] || {}).v?.g || 0 }));
    const recMes = futuros.map((ym, i) => soma(porCat.map(x => x.v[i])));

    // ---- planos Claro (quantidades)
    const P = V.planos || {}, grupos = new Set(); fechados.concat([ymHoje]).forEach(m => Object.values(P[m] || {}).forEach(g => Object.keys(g).forEach(k => grupos.add(k))));
    const planos = [...grupos].filter(g => !/Troca de chip/.test(g)).map(g => {
        const s = Object.fromEntries(fechados.map(m => [m, soma(Object.values(P[m] || {}).map(x => (x[g] || [0])[0]))]));
        const p = prever(s, fechados, epTot.idx, futuros), ja = soma(Object.values(P[ymHoje] || {}).map(x => (x[g] || [0])[0]));
        return { g, u3: soma(fechados.slice(-3).map(m => s[m])) / Math.max(1, Math.min(3, fechados.length)), q: futuros.map(ym => ym === ymHoje ? Math.max(ja, ja + p.prev[ym] * fat * fracResto) : p.prev[ym] * fat) };
    }).sort((a, b) => b.u3 - a.u3);

    // ---- despesas e outras entradas por categoria
    const futuras = (B.futuras || []).map(f => ({ d: f[0], v: +f[1] || 0, h: f[2], cat: f[3], mae: f[4], loja: f[5], conta: f[6], tipo: f[8] || 'S' }));
    const mesesFin = Object.keys(B.despesas || {}).concat(Object.keys(B.entradas || {})).sort();
    const primFin = mesesFin.find(m => m >= (primeiro || '0')) || primeiro;
    const fechFin = [...new Set(mesesFin)].filter(m => m >= primFin && m < ymHoje).sort();
    function grupoFin(fonte, tipo) {
        const chaves = {};
        Object.entries(fonte || {}).forEach(([ym, maes]) => Object.entries(maes).forEach(([mae, cs]) => Object.entries(cs).forEach(([cat, ls]) => {
            if (TRANSF.test(semAc(mae)) || TRANSF.test(semAc(cat))) return;
            if (tipo === 'E' && NAO_RECEITA_EXTRA.test(semAc(cat))) return;
            const k = mae + '|' + cat; chaves[k] = chaves[k] || {}; chaves[k][ym] = (chaves[k][ym] || 0) + soma(Object.values(ls).map(x => x[0]));
        })));
        const epF = indiceEpoca(Object.fromEntries(fechFin.map(m => [m, soma(Object.values(chaves).map(s => s[m] || 0))])), fechFin);
        return Object.entries(chaves).map(([k, s]) => {
            const [mae, cat] = k.split('|'), p = prever(s, fechFin, epF.ok ? epF.idx : Array(12).fill(1), futuros);
            const lanc = futuros.map(ym => soma(futuras.filter(f => f.tipo === tipo && f.mae === mae && f.cat === cat && f.d.slice(0, 7) === ym).map(f => f.v)));
            const feito = futuros.map(ym => s[ym] || 0);   // o que o sistema já tem no mês (pago + em aberto)
            const est = futuros.map(ym => p.prev[ym]);
            // previsto do mês = o maior entre o histórico e o que já está no sistema
            const prev = futuros.map((ym, i) => Math.max(est[i], feito[i]));
            const falta = futuros.map((ym, i) => Math.max(0, prev[i] - feito[i]));
            return { mae, cat, k, u3: soma(fechFin.slice(-3).map(m => s[m] || 0)) / Math.max(1, Math.min(3, fechFin.length)), prev, feito, lanc, falta, s };
        }).filter(x => x.u3 > 0 || soma(x.prev) > 0).sort((a, b) => b.u3 - a.u3);
    }
    const desp = grupoFin(B.despesas, 'S'), entr = grupoFin(B.entradas, 'E');
    const compras = desp.filter(x => ehCompra(x.mae, x.cat)), despOp = desp.filter(x => !ehCompra(x.mae, x.cat));
    const despMes = futuros.map((_, i) => soma(despOp.map(x => x.prev[i]))), compMes = futuros.map((_, i) => soma(compras.map(x => x.prev[i]))), entrMes = futuros.map((_, i) => soma(entr.map(x => x.prev[i])));
    const porMae = {}; despOp.forEach(x => { const o = porMae[x.mae] = porMae[x.mae] || { mae: x.mae, prev: futuros.map(() => 0), u3: 0, itens: [] }; x.prev.forEach((v, i) => o.prev[i] += v); o.u3 += x.u3; o.itens.push(x); });
    const maes = Object.values(porMae).sort((a, b) => b.u3 - a.u3);

    // ===================== CAIXA DIA A DIA =====================
    const ini = z && z.ate ? z.ate : hoje;   // último dia do extrato
    const fim = maisD(ymAdd(futuros[futuros.length - 1], 1) + '-01', -1);
    const dia = {}; const D0 = d => dia[d] = dia[d] || { ent: 0, sai: 0, it: [] };
    const add = (d, v, texto, tipo) => { if (d <= ini || d > fim || !v) return; const o = D0(d); if (v > 0) o.ent += v; else o.sai -= v; o.it.push({ t: texto, v, tipo }); };
    // já vendido: cartão a cair e DIMO
    let cr = null; try { cr = z && raiz.rlNucleo ? raiz.rlNucleo.custoReceber(z) : null; } catch (e) { cr = null; }
    if (cr) Object.entries(cr.naRuaDias).forEach(([d, v]) => add(d, v, 'Cartão já vendido (maquininha)', 'ja'));
    if (z && z.dimo) z.dimo.itens.forEach(x => { if (x.situacao === 'areceber') add(x.prev > ini ? x.prev : maisD(ini, 1), x.v, 'DIMO a receber', 'ja'); });
    // taxas da maquininha por modalidade (do mês), para tirar das vendas novas
    const taxa = { 'Crédito': 0.035, 'Débito': 0.012, 'PIX': 0.006 };
    if (cr && cr.mod) {
        const tx = f => { const e = Object.entries(cr.mod).filter(([k]) => f(semAc(k))); const b = soma(e.map(x => x[1].bruto)); return b ? soma(e.map(x => x[1].taxa)) / b : null; };
        const c = tx(k => !/PIX|DEB/.test(k)), d = tx(k => /DEB/.test(k)), p = tx(k => /PIX/.test(k));
        if (c !== null) taxa['Crédito'] = c; if (d !== null) taxa['Débito'] = d; if (p !== null) taxa['PIX'] = p;
    }
    // mistura de formas de pagamento (últimos 3 meses fechados)
    const mix = {}; fechados.slice(-3).forEach(m => Object.values((V.pag || {})[m] || {}).forEach(fs => Object.entries(fs).forEach(([f, x]) => { mix[f] = (mix[f] || 0) + x[0]; })));
    const totMix = soma(Object.entries(mix).filter(([f]) => !NAO_CAIXA.has(f)).map(x => x[1]));
    // peso de cada dia da semana nas vendas (últimas 12 semanas)
    const dias = Object.entries(V.dia || {}).filter(([d]) => d >= maisD(hoje, -84) && d < hoje);
    const pesoDow = Array(7).fill(0), nDow = Array(7).fill(0);
    dias.forEach(([d, ls]) => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); pesoDow[w] += soma(Object.values(ls).map(x => x[0])); nDow[w]++; });
    const mediaDow = pesoDow.map((p, i) => nDow[i] ? p / nDow[i] : 0), mDow = soma(mediaDow) / 7 || 1;
    const peso = d => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); const base = (mediaDow[w] || mDow) / mDow; return util(d) || w === 0 || w === 6 ? base : base * 0.3; };
    // vendas novas: a partir de amanhã (o que já foi vendido e não está na maquininha fica de fora: previsão conservadora)
    let vendasNovas = 0;
    futuros.forEach((ym, i) => {
        const d1 = ym === ymHoje ? maisD(hoje, 1) : ym + '-01', dn = ym + '-' + String(diasNoMes(ym)).padStart(2, '0');
        if (d1 > dn) return;
        const total = ym === ymHoje ? Math.max(0, recMes[i] - soma(listaLojas.map(l => soma(listaCats.map(c => jaVendido(l, c)))))) : recMes[i];
        const ds = []; for (let d = d1; d <= dn; d = maisD(d, 1)) ds.push(d);
        const pesos = ds.map(peso), sp = soma(pesos) || 1;
        ds.forEach((d, j) => {
            const v = total * pesos[j] / sp; if (!v) return;
            Object.entries(mix).forEach(([f, x]) => {
                if (NAO_CAIXA.has(f) || !totMix) return;
                const parte = v * x / totMix * (1 - (taxa[f] || 0));
                const cai = proxUtil(maisD(d, PRAZO[f] ?? 1));
                if (cai <= fim) { vendasNovas += parte; add(cai, parte, 'Vendas novas (previstas) · ' + f, 'novo'); }
            });
        });
    });
    // contas lançadas no sistema (só as da conta do banco) e outras entradas lançadas
    let atrasadas = 0, nAtras = 0, entAtras = 0, nEntAtras = 0;
    futuras.forEach(f => {
        if (TRANSF.test(semAc(f.mae)) || TRANSF.test(semAc(f.cat))) return;
        if (f.tipo === 'E') {
            if (NAO_RECEITA_EXTRA.test(semAc(f.cat))) return;
            if (f.d <= ini) { if (f.d >= maisD(ini, -60)) { entAtras += f.v; nEntAtras++; } return; }   // vencida e sem baixa: pode já ter caído
            add(f.d, f.v, 'Comissão Claro lançada · ' + (f.h || f.cat), 'ent'); return;
        }
        if (!/SANTANDER/i.test(f.conta || '')) return;
        if (f.d <= ini) { if (f.d >= maisD(ini, -30)) { atrasadas += f.v; nAtras++; if (op.atrasadas) add(maisD(ini, 1), -f.v, 'Conta atrasada · ' + f.h, 'atr'); } return; }
        add(f.d, -f.v, (ehCompra(f.mae, f.cat) ? 'Compra · ' : 'Conta lançada · ') + f.h, ehCompra(f.mae, f.cat) ? 'comp' : 'lanc');
    });
    // o que ainda vai ser lançado (pelo histórico): no dia do mês em que essa conta costuma vencer, só a parte que sai do banco
    let estimadas = 0;
    if (op.estimadas) {
        const espalhar = (x, tipo, sinal, rot) => {
            const k = tipo + '|' + x.mae + '|' + x.cat, h = (B.dias_venc || {})[k], bq = (B.banco || {})[k];
            const share = tipo === 'E' ? 1 : bq && bq[1] > 0 ? bq[0] / bq[1] : 1;
            futuros.forEach((ym, i) => {
                const v = x.falta[i] * share; if (v < 1) return;
                const dn = diasNoMes(ym), hist = h && soma(h) > 0 ? h.slice(0, dn) : null, sh = hist ? soma(hist) : 0;
                const partes = hist && sh > 0 ? hist.map((p, j) => [j + 1, p / sh]).filter(p => p[1] > 0) : [[10, 1]];
                partes.forEach(([dd, fr]) => {
                    const d = ym + '-' + String(dd).padStart(2, '0');
                    // dia já passado: se foi paga, já saiu do saldo do banco (não conta de novo)
                    if (d <= ini) return;
                    if (sinal < 0) estimadas += v * fr;
                    add(proxUtil(d), sinal * v * fr, rot + x.cat, tipo === 'E' ? 'entEst' : 'est');
                });
            });
        };
        despOp.forEach(x => espalhar(x, 'S', -1, 'A lançar (estimado) · '));
        compras.forEach(x => espalhar(x, 'S', -1, 'Compra a lançar (estimada) · '));
        entr.forEach(x => espalhar(x, 'E', 1, 'Comissão Claro a lançar (estimada) · '));
    }
    const saldo0 = op.saldo !== null && op.saldo !== undefined && op.saldo !== '' ? +op.saldo : null;
    const curva = []; let s = saldo0 || 0, min = null, primVermelho = null, primAmarelo = null;
    for (let d = maisD(ini, 1); d <= fim; d = maisD(d, 1)) {
        const x = dia[d] || { ent: 0, sai: 0, it: [] }; s += x.ent - x.sai;
        const cor = s < op.limite ? 'r' : s < op.limite * 1.5 ? 'a' : 'v';
        curva.push({ d, s, ent: x.ent, sai: x.sai, it: x.it, cor });
        if (!min || s < min.s) min = { d, s };
        if (cor === 'r' && !primVermelho) primVermelho = { d, s };
        if (cor !== 'v' && !primAmarelo) primAmarelo = { d, s };
    }
    return { hoje, ymHoje, fechados, futuros, primeiro, listaCats, listaLojas, porCat, porLoja, recMes, planos, desp, despOp, compras, maes, entr, despMes, compMes, entrMes,
        curva, min, primVermelho, primAmarelo, ini, fim, saldo0, atrasadas, nAtras, entAtras, nEntAtras, vendasNovas, estimadas, mix, totMix, taxa, faixa, fat, epTot, pt, cr, prod: V.prod || {}, fechFin };
}

// ===================== TELA =====================
function svgBarras(hist, prev, rotulos, faixa) {
    const todos = hist.concat(prev), mx = Math.max(1, ...todos.map(v => v * (1 + faixa))), W = 640, H = 170, n = todos.length, bw = W / n;
    const y = v => H - 18 - v / mx * (H - 30);
    const barras = todos.map((v, i) => {
        const fut = i >= hist.length, x = i * bw + bw * 0.15, w = bw * 0.7;
        return `<rect x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="${w.toFixed(1)}" height="${(H - 18 - y(v)).toFixed(1)}" rx="2" fill="${fut ? 'var(--ac2,#7aa7ff)' : 'var(--ac,#3b6cff)'}" opacity="${fut ? 0.55 : 0.9}"><title>${rotulos[i]}: ${R(v)}</title></rect>`
            + (fut ? `<line x1="${(x + w / 2).toFixed(1)}" x2="${(x + w / 2).toFixed(1)}" y1="${y(v * (1 + faixa)).toFixed(1)}" y2="${y(v * (1 - faixa)).toFixed(1)}" stroke="currentColor" opacity=".45"/>` : '')
            + (i % Math.ceil(n / 12) === 0 || fut ? `<text x="${(x + w / 2).toFixed(1)}" y="${H - 4}" font-size="9" text-anchor="middle" fill="currentColor" opacity=".7">${rotulos[i]}</text>` : '');
    }).join('');
    return `<svg class="rl-svg pv-barras" viewBox="0 0 ${W} ${H}" role="img" aria-label="Vendas por mês: histórico e previsão">${barras}</svg>
        <p class="robo-meta"><span class="pv-leg pv-leg-h"></span> vendido &nbsp; <span class="pv-leg pv-leg-p"></span> previsto (o risco mostra a faixa entre o cenário fraco e o forte)</p>`;
}

function calendario(c, limite) {
    const meses = [...new Set(c.curva.map(x => x.d.slice(0, 7)))];
    const por = Object.fromEntries(c.curva.map(x => [x.d, x]));
    return `<div class="pv-cal">${meses.map(ym => {
        const dn = diasNoMes(ym), w0 = new Date(ym + '-01T12:00:00Z').getUTCDay();
        const cel = Array(w0).fill('<div class="pv-d pv-vazio"></div>');
        for (let i = 1; i <= dn; i++) {
            const d = ym + '-' + String(i).padStart(2, '0'), x = por[d];
            if (!x) { cel.push(`<div class="pv-d pv-fora"><span>${i}</span></div>`); continue; }
            cel.push(`<button class="pv-d pv-${x.cor}${d === (c.primVermelho || {}).d ? ' pv-marca' : ''}" onclick="pvDia('${d}')" title="${dmy(d)}: saldo previsto ${R(x.s)}"><span>${i}</span><b>${Rk(x.s)}</b></button>`);
        }
        return `<div class="pv-mes"><h4>${MESES_L[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}</h4><div class="pv-sem">${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(l => `<i>${l}</i>`).join('')}</div><div class="pv-grade">${cel.join('')}</div></div>`;
    }).join('')}</div>
    <p class="robo-meta"><span class="pv-leg pv-v"></span> acima de ${R(limite * 1.5)} &nbsp; <span class="pv-leg pv-a"></span> entre ${R(limite)} e ${R(limite * 1.5)} (atenção) &nbsp; <span class="pv-leg pv-r"></span> abaixo do limite de ${R(limite)} · toque num dia para ver o que entra e sai</p>
    <div id="pvDiaBox"></div>`;
}

function opcoes() {
    const ls = raiz.localStorage;
    return {
        limite: +(($q('#pvLimite') || {}).value || (ls && ls.getItem('pv_limite')) || 30000),
        cenario: ($q('#pvCenario') || {}).value || 'prov',
        saldo: ($q('#pvSaldo') || {}).value,
        estimadas: ($q('#pvEstimadas') || { checked: true }).checked,
        atrasadas: ($q('#pvAtrasadas') || { checked: false }).checked
    };
}

async function renderPrevisao(forcar) {
    const box = $q('#pvConteudo'); if (!box) return;
    if (!sb) { box.innerHTML = '<p class="robo-meta">Entre na sua conta para ver a previsão.</p>'; return; }
    box.innerHTML = '<p class="robo-meta">Juntando o histórico do sistema, o banco e as contas…</p>';
    let B, z = null;
    try { B = await carregar(forcar); } catch (e) { box.innerHTML = '<p class="robo-meta">Não consegui ler o histórico: ' + esc(e.message) + '</p>'; return; }
    if (!B || !B.vendas) { box.innerHTML = '<p class="robo-meta">O robô ainda não leu o histórico do sistema.</p>'; return; }
    try { if (D && D.tabs && raiz.rlNucleo) z = await raiz.rlNucleo.juntar(); } catch (e) { console.warn('previsão: banco', e); }
    // saldo do banco (último do extrato) como ponto de partida, se o usuário não digitou outro
    const inS = $q('#pvSaldo');
    let saldoBanco = null;
    try { const ult = z ? X().cronologico(z.banco).filter(l => l.s !== null && l.s !== undefined) : []; saldoBanco = ult.length ? ult[ult.length - 1].s : null; } catch (e) { /* sem extrato */ }
    if (inS && inS.value === '' && saldoBanco !== null) inS.value = Math.round(saldoBanco);
    const op = opcoes();
    try { raiz.localStorage && raiz.localStorage.setItem('pv_limite', op.limite); } catch (e) { /* sem armazenamento */ }
    if ($q('#pvLimite') && !$q('#pvLimite').value) $q('#pvLimite').value = op.limite;
    let c; try { c = montar(B, z, op); } catch (e) { console.error(e); box.innerHTML = '<p class="robo-meta">Erro ao calcular a previsão: ' + esc(e.message) + '</p>'; return; }
    ULT = c; PV.ultimo = c;
    $q('#pvPeriodo').textContent = `Histórico de ${nmL(c.primeiro)} até hoje (${c.fechados.length} meses fechados) · lido do sistema em ${typeof dataHoraRobo === 'function' ? dataHoraRobo(B.em) : B.em}${z ? ' · banco até ' + dmy(c.ini) : ''}`;
    const F = c.futuros, i6 = [1, 2, 3, 4, 5, 6], cab = F.map((ym, i) => `<th class="num">${nm(ym)}${i === 0 ? '<br><small>(mês atual)</small>' : ''}</th>`).join('');
    const rec6 = soma(i6.map(i => c.recMes[i])), desp6 = soma(i6.map(i => c.despMes[i])), comp6 = soma(i6.map(i => c.compMes[i])), ent6 = soma(i6.map(i => c.entrMes[i]));
    const ult3 = soma(c.fechados.slice(-3).map(m => soma(c.porCat.map(x => x.hist[c.fechados.indexOf(m)] || 0)))) / Math.max(1, Math.min(3, c.fechados.length));
    const html = [];

    // ---- 1. resumo
    const frases = [];
    frases.push(`Nos próximos 6 meses (${nm(F[1])} a ${nm(F[6])}), a previsão de vendas é de <b>${R(rec6)}</b> — em média <b>${R(rec6 / 6)}</b> por mês, contra ${R(ult3)} na média dos últimos 3 meses fechados.`);
    const melhor = i6.reduce((a, i) => c.recMes[i] > c.recMes[a] ? i : a, 1), pior = i6.reduce((a, i) => c.recMes[i] < c.recMes[a] ? i : a, 1);
    if (c.epTot.ok) frases.push(`Pela época do ano, o mês mais forte deve ser <b>${nmL(F[melhor])}</b> (${R(c.recMes[melhor])}) e o mais fraco <b>${nmL(F[pior])}</b> (${R(c.recMes[pior])}).`);
    else frases.push('Ainda não há 12 meses de histórico: a previsão usa a média recente e a tendência, sem o efeito da época do ano.');
    const cel = c.porCat.find(x => x.c === 'Celular');
    if (cel) frases.push(`Celulares: cerca de <b>${Math.round(soma(i6.map(i => cel.q[i])) / 6)}</b> aparelhos por mês, <b>${pc(soma(i6.map(i => cel.v[i])), rec6)}</b> de tudo o que a empresa vende.`);
    if (c.saldo0 !== null) {
        if (c.primVermelho) frases.push(`⚠️ O caixa fica <b>abaixo do limite de ${R(op.limite)}</b> em <b>${dmy(c.primVermelho.d)}</b> (saldo previsto ${R(c.primVermelho.s)}). Ponto mais baixo: <b>${R(c.min.s)}</b> em ${dmy(c.min.d)}.`);
        else frases.push(`✅ Pela previsão, o caixa não fica abaixo do limite de ${R(op.limite)} até ${dmy(c.fim)}. Ponto mais baixo: <b>${R(c.min.s)}</b> em ${dmy(c.min.d)}.`);
    }
    frases.push(`Despesas previstas nos 6 meses: <b>${R(desp6)}</b> (fora compra de mercadoria, prevista em ${R(comp6)}). ${c.maes[0] ? `A maior é <b>${esc(c.maes[0].mae.toLowerCase())}</b>: ${R(soma(i6.map(i => c.maes[0].prev[i])))}.` : ''}`);
    html.push(card('pvLeitura', '🧭 Leitura da previsão', 'Em poucas frases, o que vem pela frente se a empresa continuar no ritmo do histórico.',
        `<div class="ex-cards">${kpi('Vendas previstas · 6 meses', R(rec6), 'média ' + R(rec6 / 6) + '/mês', 'ok')}${kpi('Despesas previstas · 6 meses', R(desp6), '+ ' + R(comp6) + ' em compras', 'ba')}${kpi('Comissões Claro · 6 meses', R(ent6), 'margem, rebate, adicional e comissões')}${c.saldo0 !== null ? kpi('Menor saldo previsto', R(c.min.s), dmy(c.min.d), c.min.s < op.limite ? 'ba' : 'ok') : kpi('Saldo de partida', '—', 'suba o extrato ou digite')}</div>
        <ul class="rl-frases">${frases.map(f => `<li>${f}</li>`).join('')}</ul>`));

    // ---- 2. calendário do caixa
    html.push(card('pvCaixa', `📅 Calendário do caixa até ${dmy(c.fim)}`, `Saldo previsto da conta no fim de cada dia: saldo de partida + cartão e DIMO já vendidos + vendas novas previstas (no dia em que cada forma de pagamento cai na conta, já sem a taxa) + comissões da Claro − contas lançadas no sistema${op.estimadas ? ' − o que ainda deve ser lançado pelo histórico' : ''}.`,
        c.saldo0 === null ? '<p class="robo-meta">Digite o saldo de partida acima (ou suba o extrato do banco) para montar o calendário.</p>' :
        `<div class="ex-cards">${kpi('Saldo de partida', R(c.saldo0), dmy(c.ini))}${kpi('Vendas novas que caem na conta', R(c.vendasNovas), 'já sem taxa da maquininha', 'ok')}${kpi('Despesas a lançar (estimadas)', R(c.estimadas), op.estimadas ? 'pelo histórico de cada conta' : 'desligado', 'ba')}${c.primVermelho ? kpi('Primeiro dia vermelho', dmy(c.primVermelho.d), 'saldo ' + R(c.primVermelho.s), 'ba') : kpi('Dias vermelhos', 'nenhum', 'até ' + dmy(c.fim), 'ok')}</div>
        ${calendario(c, op.limite)}
        ${c.nEntAtras ? `<p class="robo-meta">Fora do calendário: ${c.nEntAtras} comissão(ões) da Claro com vencimento já passado e sem baixa no sistema (${R(c.entAtras)}). Se não caíram, cobre a Claro; se caíram, dê baixa no sistema.</p>` : ''}
        ${c.nAtras ? leitura(`${c.nAtras} conta(s) com vencimento nos últimos 30 dias estão em aberto no sistema (${R(c.atrasadas)}). ${op.atrasadas ? 'Estão sendo contadas como pagas amanhã.' : 'Não estão no calendário: se ainda vão ser pagas, marque "Contar atrasadas".'} Dar baixa no sistema deixa a previsão mais certa.`) : ''}`));

    // ---- 3. vendas por tipo
    const histRot = c.fechados.slice(-12).map(nm), histVal = c.fechados.slice(-12).map(m => soma(c.porCat.map(x => x.hist[c.fechados.indexOf(m)] || 0)));
    html.push(card('pvVendas', '🛒 Vendas previstas por tipo de produto', `Quanto deve entrar de venda em cada mês e quantas unidades. Cenário: ${op.cenario === 'pess' ? 'fraco' : op.cenario === 'otim' ? 'forte' : 'provável'} (faixa de ±${pc(c.faixa, 1)} conforme o quanto as vendas variam).`,
        `${svgBarras(histVal, F.slice(1).map((_, i) => c.recMes[i + 1]), histRot.concat(F.slice(1).map(nm)), c.faixa)}
        <div class="wrap"><table class="ex-tab"><thead><tr><th>Tipo</th><th class="num">Média 3 meses</th>${cab}<th class="num">6 meses</th></tr></thead><tbody>
        ${c.porCat.filter(x => soma(x.v) > 0 || soma(x.q) > 0).map(x => { const u3 = soma(x.hist.slice(-3)) / Math.max(1, Math.min(3, x.hist.length)); return `<tr><td>${esc(x.c)}</td><td class="num">${R(u3)}</td>${x.v.map((v, i) => `<td class="num">${R(v)}<br><small>${Math.round(x.q[i])} un.</small></td>`).join('')}<td class="num"><b>${R(soma(i6.map(i => x.v[i])))}</b><br><small>${Math.round(soma(i6.map(i => x.q[i])))} un.</small></td></tr>`; }).join('')}
        <tr class="pv-tot"><td><b>Total</b></td><td class="num"><b>${R(ult3)}</b></td>${c.recMes.map(v => `<td class="num"><b>${R(v)}</b></td>`).join('')}<td class="num"><b>${R(rec6)}</b></td></tr></tbody></table></div>
        <p class="robo-meta">Mês atual = o que já foi vendido até hoje + o previsto para os dias que faltam. "Serviços Claro" e parte dos chips aparecem com valor zero porque a receita deles vem da comissão da Claro (veja abaixo).</p>`));

    // ---- 4. por loja e região
    const regs = {}; c.porLoja.forEach(o => { const r = regs[o.r] = regs[o.r] || { r: o.r, v: F.map(() => 0), u3: 0 }; o.v.forEach((v, i) => r.v[i] += v); r.u3 += o.u3; });
    html.push(card('pvLojas', '🏬 Vendas previstas por loja e região', 'Cada loja com a sua própria média, tendência e época do ano. A coluna "vs. ano passado" compara o último mês fechado com o mesmo mês do ano anterior.',
        `<div class="wrap"><table class="ex-tab"><thead><tr><th>Loja</th><th class="num">Média 3 meses</th>${cab}<th class="num">6 meses</th><th class="num">Parte</th><th class="num">vs. ano passado</th></tr></thead><tbody>
        ${c.porLoja.map(o => `<tr><td>${esc(o.l)}<br><small>${esc(o.r)}</small></td><td class="num">${R(o.u3)}</td>${o.v.map(v => `<td class="num">${R(v)}</td>`).join('')}<td class="num"><b>${R(soma(i6.map(i => o.v[i])))}</b></td><td class="num">${pc(soma(i6.map(i => o.v[i])), rec6)}</td><td class="num ${o.aa === null ? '' : o.aa >= 0 ? 'ok' : 'ba'}">${o.aa === null ? '—' : (o.aa >= 0 ? '+' : '') + pc(o.aa, 1)}</td></tr>`).join('')}
        </tbody></table></div>
        <details class="ex-dias" open><summary>Por região</summary><div class="wrap"><table class="ex-tab"><thead><tr><th>Região</th><th class="num">Média 3 meses</th>${cab}<th class="num">6 meses</th></tr></thead><tbody>
        ${Object.values(regs).sort((a, b) => b.u3 - a.u3).map(r => `<tr><td>${esc(r.r)}</td><td class="num">${R(r.u3)}</td>${r.v.map(v => `<td class="num">${R(v)}</td>`).join('')}<td class="num"><b>${R(soma(i6.map(i => r.v[i])))}</b></td></tr>`).join('')}</tbody></table></div></details>`));

    // ---- 5. Claro: ativações e outras receitas
    html.push(card('pvClaro', '📶 Ativações Claro e outras receitas', 'Quantidade de planos e serviços que devem ser ativados (é o que gera a comissão da Claro) e quanto a Claro deve pagar: margem e rebate de aparelho, adicional do cartão, comissão móvel e residencial. As "vendas de aparelho/chip/acessório" lançadas em Outras Entradas ficam de fora, porque já estão nas vendas das lojas.',
        `${c.planos.length ? `<div class="wrap"><table class="ex-tab"><thead><tr><th>Ativação</th><th class="num">Média 3 meses</th>${cab}</tr></thead><tbody>${c.planos.map(p => `<tr><td>${esc(p.g)}</td><td class="num">${Math.round(p.u3)}</td>${p.q.map(q => `<td class="num">${Math.round(q)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="robo-meta">Sem ativações no histórico.</p>'}
        ${c.entr.length ? `<h4>Comissões e repasses da Claro (Outras Entradas)</h4><div class="wrap"><table class="ex-tab"><thead><tr><th>Categoria</th><th class="num">Média 3 meses</th>${cab}<th class="num">6 meses</th></tr></thead><tbody>${c.entr.slice(0, 15).map(x => `<tr><td>${esc(x.cat)}<br><small>${esc(x.mae)}</small></td><td class="num">${R(x.u3)}</td>${x.prev.map((v, i) => `<td class="num">${R(v)}${x.lanc[i] ? `<br><small>lançado ${R(x.lanc[i])}</small>` : ''}</td>`).join('')}<td class="num"><b>${R(soma(i6.map(i => x.prev[i])))}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="robo-meta">As outras entradas (comissões) ainda não foram lidas do sistema.</p>'}`));

    // ---- 6. despesas
    html.push(card('pvDesp', '🧾 Despesas previstas', 'Por grupo de despesa. Em cada mês: o maior valor entre o histórico (média recente com a época do ano — por exemplo, 13º salário) e o que já está lançado no sistema. Toque num grupo para ver as contas.',
        `<div class="wrap"><table class="ex-tab"><thead><tr><th>Grupo</th><th class="num">Média 3 meses</th>${cab}<th class="num">6 meses</th></tr></thead><tbody>
        ${c.maes.map(m => `<tr><td><details><summary>${esc(m.mae)}</summary><table class="ex-tab pv-sub"><tbody>${m.itens.slice(0, 25).map(x => `<tr><td>${esc(x.cat)}</td><td class="num">${R(x.u3)}</td>${x.prev.map((v, i) => `<td class="num">${R(v)}${x.falta[i] > 1 ? `<br><small>a lançar ${R(x.falta[i])}</small>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></details></td><td class="num">${R(m.u3)}</td>${m.prev.map(v => `<td class="num">${R(v)}</td>`).join('')}<td class="num"><b>${R(soma(i6.map(i => m.prev[i])))}</b></td></tr>`).join('')}
        <tr class="pv-tot"><td><b>Total despesas</b></td><td class="num"></td>${c.despMes.map(v => `<td class="num"><b>${R(v)}</b></td>`).join('')}<td class="num"><b>${R(desp6)}</b></td></tr>
        ${c.compras.length ? `<tr><td>Compra de mercadoria</td><td class="num">${R(soma(c.compras.map(x => x.u3)))}</td>${c.compMes.map(v => `<td class="num">${R(v)}</td>`).join('')}<td class="num"><b>${R(comp6)}</b></td></tr>` : ''}
        </tbody></table></div>
        <div class="ex-cards">${F.slice(1).map((ym, j) => { const i = j + 1, r = c.recMes[i] + c.entrMes[i] - c.despMes[i] - c.compMes[i]; return kpi('Resultado de caixa ' + nm(ym), R(r), 'vendas + receitas − despesas − compras', r >= 0 ? 'ok' : 'ba'); }).join('')}</div>
        <p class="robo-meta">Resultado de caixa (não é lucro contábil): o custo das mercadorias entra pelas compras, quando são pagas.</p>`));

    // ---- 7. produtos campeões
    const ult3m = c.fechados.slice(-3), campeoes = {};
    ult3m.forEach(m => Object.entries(c.prod[m] || {}).forEach(([cat, ps]) => Object.entries(ps).forEach(([p, x]) => { const o = campeoes[cat] = campeoes[cat] || {}; o[p] = o[p] || [0, 0]; o[p][0] += x[0]; o[p][1] += x[1]; })));
    const cats = Object.keys(campeoes).sort((a, b) => ORDEM_CAT.indexOf(a) - ORDEM_CAT.indexOf(b));
    if (cats.length) html.push(card('pvProd', '🏆 O que mais vende', `Os produtos mais vendidos nos últimos 3 meses fechados e quantos devem sair por mês nesse ritmo (já com a época de ${nm(F[1])}). Bom para planejar a compra e o estoque.`,
        `<div class="grid two">${cats.map(cat => { const ps = Object.entries(campeoes[cat]).sort((a, b) => b[1][0] - a[1][0]).slice(0, 8), fatorEp = (c.epTot.idx[+F[1].slice(5, 7) - 1] || 1) * c.fat;
            return `<div class="wrap"><h4>${esc(cat)}</h4><table class="ex-tab"><thead><tr><th>Produto</th><th class="num">3 meses</th><th class="num">Previsto ${nm(F[1])}</th></tr></thead><tbody>${ps.map(([p, x]) => `<tr><td><small>${esc(p)}</small></td><td class="num">${x[0]}<br><small>${R(x[1])}</small></td><td class="num">${Math.max(1, Math.round(x[0] / ult3m.length * fatorEp))} un.</td></tr>`).join('')}</tbody></table></div>`; }).join('')}</div>`));

    // ---- 8. como é feito
    html.push(card('pvMetodo', '🔎 Como a previsão é feita', 'Para conferir e confiar nos números.',
        `<ul class="rl-frases">
        <li>Base: média dos últimos 3 meses fechados (o mais recente pesa 50%, o anterior 30% e o outro 20%), calculada para cada loja e cada tipo de produto.</li>
        <li>Época do ano: ${c.epTot.ok ? `com ${c.fechados.length} meses de histórico, cada mês tem o seu índice (ex.: ${F.slice(1, 4).map(ym => nm(ym) + ' ' + pc(c.epTot.idx[+ym.slice(5, 7) - 1], 1)).join(', ')} da média).` : 'ainda sem 12 meses, não é usada.'}</li>
        <li>Tendência: a diferença entre os últimos 3 meses e os 3 anteriores, pela metade e no máximo 3% ao mês (para não exagerar).</li>
        <li>Cenários: fraco e forte mudam as vendas em ±${pc(c.faixa, 1)}, que é o quanto as vendas costumam variar de um mês para outro.</li>
        <li>Dinheiro das vendas: ${Object.entries(c.mix).filter(([f]) => !NAO_CAIXA.has(f)).sort((a, b) => b[1] - a[1]).map(([f, v]) => `${esc(f)} ${pc(v, c.totMix)} (cai em ${PRAZO[f] ?? 1} dia${(PRAZO[f] ?? 1) === 1 ? '' : 's'})`).join(', ')}. Taxas usadas: crédito ${pc(c.taxa['Crédito'], 1, 2)}, débito ${pc(c.taxa['Débito'], 1, 2)}, PIX ${pc(c.taxa['PIX'], 1, 2)}.</li>
        <li>Contas: as lançadas no sistema entram no dia do vencimento (só as da conta Santander). O que ainda falta lançar entra no dia do mês em que aquela conta costuma vencer.</li>
        <li>Fica de fora: aplicações, resgates e transferências entre contas (o dinheiro só muda de lugar).</li></ul>`));

    box.innerHTML = html.join('');
}

raiz.renderPrevisao = renderPrevisao;
raiz.pvDia = d => {
    const c = ULT; if (!c) return;
    const x = c.curva.find(y => y.d === d), box = $q('#pvDiaBox'); if (!x || !box) return;
    const grupos = {}; x.it.forEach(i => { const k = i.t.replace(/ · .*/, ''); grupos[k] = grupos[k] || { t: k, v: 0, n: 0, itens: [] }; grupos[k].v += i.v; grupos[k].n++; grupos[k].itens.push(i); });
    box.innerHTML = `<div class="pv-diabox"><h4>${dmy(d)} · saldo previsto <b class="${x.cor === 'r' ? 'ba' : x.cor === 'v' ? 'ok' : ''}">${R(x.s)}</b></h4>
        ${x.it.length ? `<table class="ex-tab"><tbody>${Object.values(grupos).sort((a, b) => a.v - b.v).map(g => `<tr><td>${esc(g.t)}${g.n > 1 || /lançad|Compra/.test(g.t) ? `<br><small>${g.itens.slice(0, 6).map(i => esc(i.t.split(' · ')[1] || '') + ' ' + R(Math.abs(i.v))).join(' · ')}${g.itens.length > 6 ? ' …' : ''}</small>` : ''}</td><td class="num ${g.v < 0 ? 'ba' : 'ok'}">${R(g.v)}</td></tr>`).join('')}</tbody></table>` : '<p class="robo-meta">Nenhum movimento previsto neste dia.</p>'}</div>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
};
raiz.pvCopiar = () => {
    const c = ULT; if (!c) return;
    const t = [...document.querySelectorAll('#pvLeitura li')].map(li => '• ' + li.textContent).join('\n');
    navigator.clipboard && navigator.clipboard.writeText('Previsão — ' + dmy(c.hoje) + '\n' + t);
    const m = $q('#pvMsg'); if (m) { m.textContent = 'Leitura copiada.'; setTimeout(() => m.textContent = '', 3000); }
};
})(window);
