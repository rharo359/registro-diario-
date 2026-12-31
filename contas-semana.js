/* Contas da semana — pedido do usuário em 22/12/2026.
 * Ciclo de sábado a sexta. Compara a semana com o mesmo período do mês passado (cada data menos um mês)
 * e mostra as contas que estavam lá e ainda não estão nesta semana. O usuário escolhe o que lançar e o
 * robô "Lançar Saídas" lança no Controle Celular. Também gera o relatório da semana em imagem (modelo azul,
 * com a logo), para mandar ao chefe.
 * Chaves no app_state: robo_semana_comando (painel → robô), robo_semana_status e robo_semana_contas (robô → painel),
 * semana_regras (o que não é conta fixa; só o painel grava). As contas lançadas entram em "saidas", como na aba Saídas.
 */
const SM_CHAVES = ['robo_semana_status', 'robo_semana_comando', 'semana_regras', 'semana_ocultas'];
// exemplos dados pelo usuário (impulsionamento e frete), as despesas do caixa da loja e as compras de fornecedor (cada nota tem seu boleto)
const SM_REGRAS_PADRAO = [{ tipo: 'palavra', valor: 'IMPULSIONAMENTO' }, { tipo: 'palavra', valor: 'FRETE' }, { tipo: 'conta', valor: 'CAIXA' }, { tipo: 'categoria', valor: 'COMPRAS' }];
const SM_MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
const SM_MES3 = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const SM_DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const SM_MAX_ITENS = 6; // categoria com mais contas que isso vira uma linha só no relatório
const SM = { ini: null, sel: {}, edit: {}, sig: '', contasEm: null, nuvem: false, cmp: null, rel: null, linhasSemana: [], regraItem: null, img: null, logo: null };

// ===== datas (AAAA-MM-DD; meio-dia evita erro de fuso) =====
const smYmd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const smData = s => new Date(s + 'T12:00:00');
const smMaisDias = (s, n) => { const d = smData(s); d.setDate(d.getDate() + n); return smYmd(d); };
function smMaisMes(s, n) {
    const [a, m, d] = s.split('-').map(Number), t = new Date(a, m - 1 + n, 1, 12), ult = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    t.setDate(Math.min(d, ult));
    return smYmd(t);
}
const smEntre = (a, b) => Math.round((smData(b) - smData(a)) / 864e5);
const smDm = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '';
const smDmy = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
const smDiaSemana = s => SM_DIAS[smData(s).getDay()];
const smSabado = hoje => { const d = smData(hoje); d.setDate(d.getDate() + (6 - d.getDay() + 7) % 7); return smYmd(d); }; // sábado de hoje em diante
const smSemanaN = s => Math.floor((Math.floor(smData(s).getTime() / 864e5) - 2) / 7); // semanas de sábado a sexta
const smCent = v => Math.round((+v || 0) * 100) / 100;
const smBrl = v => (+v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// ===== textos =====
const smSemAcento = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const smTexto = t => smSemAcento(t).replace(/[^A-Z0-9]+/g, ' ').trim();
const SM_FORA = new Set([...SM_MESES.map(smSemAcento), ...SM_MES3, 'REF', 'REFERENTE', 'REFERENCIA', 'A', 'O', 'E', 'DE', 'DA', 'DO', 'DAS', 'DOS',
    'PARCELA', 'DIAS', 'DIA', 'MES', 'SEMANA', 'EM', 'NO', 'NA', 'PARA', 'PRA', 'AO', 'AOS', 'COM', 'POR']);
// palavras que identificam a conta: sem mês, número, data nem palavra curta (assim "FGTS REF A NOV 26" = "FGTS REF A DEZ 26")
const smPalavras = t => smTexto(t).split(' ').filter(p => p.length > 1 && !/\d/.test(p) && !SM_FORA.has(p));
const smChave = (h, c) => smPalavras(h).join(' ') + '|' + smTexto(c);
function smParecido(A, B) {
    if (!A.size || !B.size) return false;
    let i = 0;
    A.forEach(p => { if (B.has(p)) i++; });
    const menor = Math.min(A.size, B.size);
    return i > 0 && (i / (A.size + B.size - i) >= 0.6 || (i === menor && menor >= 2));
}
// parcela escrita no começo do histórico: "2/2 SORTEIO CLEE" é a parcela 2 de 2
function smParcelaHist(h) {
    const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/.exec(String(h || ''));
    return m && +m[1] >= 1 && +m[1] <= +m[2] && +m[2] <= 24 && +m[2] > 1 ? { k: +m[1], n: +m[2] } : null;
}
// o mês do histórico anda junto: "FGTS REF A NOV 26" vira "FGTS REF A DEZ 26"; "DEZ 26" vira "JAN 27";
// e a parcela do começo também: "1/2 PLACAS" vira "2/2 PLACAS"
function smHistProx(h) {
    const pc = smParcelaHist(h);
    if (pc && pc.k < pc.n) h = String(h).replace(/^(\s*)(\d{1,2})(\s*\/)/, (m, a, k, b) => a + (pc.k + 1) + b);
    const re = /(^|[^A-Za-zÀ-ÿ])(JANEIRO|FEVEREIRO|MARÇO|MARCO|ABRIL|MAIO|JUNHO|JULHO|AGOSTO|SETEMBRO|OUTUBRO|NOVEMBRO|DEZEMBRO|JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)(\s*\/?\s*)(\d{4}|\d{2})?(?![A-Za-zÀ-ÿ0-9])/gi;
    return String(h || '').replace(re, (m, antes, mes, sep, ano) => {
        const M = smSemAcento(mes);
        let i = SM_MESES.findIndex(n => smSemAcento(n) === M);
        const longo = i >= 0;
        if (!longo) i = SM_MES3.indexOf(M);
        if (i < 0) return m;
        const j = (i + 1) % 12;
        let novo = longo ? SM_MESES[j] : SM_MES3[j];
        if (mes === mes.toLowerCase()) novo = novo.toLowerCase();
        else if (mes !== mes.toUpperCase()) novo = novo[0] + novo.slice(1).toLowerCase();
        let a = ano || '';
        if (a && j === 0) a = a.length === 2 ? String((+a + 1) % 100).padStart(2, '0') : String(+a + 1);
        return antes + novo + sep + a;
    });
}
// rótulo do relatório: "ÁGUA E IPTU LOJA ICOARACI" vira "Água e IPTU Loja Icoaraci"; tira CPF e telefone
const SM_SIGLAS = new Set('FGTS INSS IPTU PIX VT VA BI TI CNPJ CPF DAS IBL NF PME SDR RH DARF ICMS ISS IR IRRF PIS COFINS CSLL LTDA ME MEI GPS TV XP DJ LED IA PJ PF CLT ADM PGM SA'.split(' '));
const SM_MINUSC = new Set('DE DA DO DAS DOS E A O AS OS EM NA NO NAS NOS PARA PRA POR COM AO AOS'.split(' '));
const smLimpo = h => String(h || '').replace(/\d{6,}/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–,.]+|[\s\-–,]+$/g, '').trim();
function smTitulo(t) {
    return String(t || '').toLowerCase().replace(/[A-Za-zÀ-ÿ0-9ºª]+/g, (p, i) => {
        const S = smSemAcento(p);
        if (SM_SIGLAS.has(S) || (/^[A-Z]{2,4}$/.test(S) && !/[AEIOUY]/.test(S))) return p.toUpperCase();
        if (i > 0 && SM_MINUSC.has(S)) return p;
        return p[0].toUpperCase() + p.slice(1);
    });
}
const smRotulo = h => smTitulo(smLimpo(h));

// ===== o que não é conta fixa =====
function smRegras() { const r = typeof sdr !== 'undefined' && sdr.semana_regras; return Array.isArray(r && r.naoFixas) ? r.naoFixas : SM_REGRAS_PADRAO; }
const smPalavraBate = (p, w) => p === w || (Math.min(p.length, w.length) >= 5 && (p.startsWith(w) || w.startsWith(p)));
function smRegraDe(r, regras) {
    for (const g of regras) {
        const v = smTexto(g.valor);
        if (!v) continue;
        if (g.tipo === 'conta' && smTexto(r.conta) === v) return `conta ${g.valor}`;
        if (g.tipo === 'categoria' && smTexto(r.cat) === v) return `categoria ${g.valor}`;
        if (g.tipo === 'exata' && r.k === g.valor) return 'você marcou esta conta';
        if (g.tipo === 'palavra') {
            const t = smTexto(r.hist);
            if (v.includes(' ') ? (' ' + t + ' ').includes(' ' + v + ' ') : t.split(' ').some(p => smPalavraBate(p, v))) return `"${g.valor}" no histórico`;
        }
    }
    return '';
}

// ===== linhas: as do sistema (lidas pelo robô) e as do painel ainda não lançadas =====
function smLinhasSistema(d) {
    const c = (d && d.colunas) || [];
    return ((d && d.linhas) || []).map(a => { const o = { fonte: 'sistema' }; c.forEach((k, i) => { o[k] = a[i]; }); o.valor = +o.valor || 0; return o; });
}
// saída do painel já lançada aparece na leitura do sistema feita depois; "Já existe?" é conta que já está lá
function smLinhasPainel(lista, lanc, lidoEm, situacao) {
    const desde = Date.parse(lidoEm || '') || 0;
    return lista.filter(s => s && s.vencimento && +s.valorVenc > 0).filter(s => {
        const k = situacao(s).k, l = lanc[s.id] || {};
        if (k === 'duvida') return false;
        if (k === 'lancada') return !l.achada && Date.parse(l.em || '') > desde;
        return true;
    }).map(s => ({ fonte: 'painel', id: s.id, venc: s.vencimento, valor: smCent(s.valorVenc), hist: s.historico || '', cat: s.categoria || '', mae: s.categoriaMae || '',
        conta: s.conta || '', local: s.ratear ? '' : (s.local || ''), loja1: s.ratear ? (((s.rateio || [])[0] || {}).local || '') : '', rat: s.ratear ? 1 : 0, vend: s.vendedor || '', forn: s.pessoaNome || '', doc: s.data || '' }));
}

// ===== comparar com o mês passado =====
// copias: as saídas do painel que esta aba já criou ("copiaDe" diz de qual conta do mês passado vieram)
function smComparar(linhas, ini, regras, copias) {
    const fim = smMaisDias(ini, 6), noPeriodo = s => s >= ini && s <= fim, naSemana = l => noPeriodo(l.venc);
    const L = linhas.filter(l => l.venc && l.valor > 0).map(l => { const w = smPalavras(l.hist); return Object.assign({}, l, { k: w.join(' ') + '|' + smTexto(l.cat), ws: new Set(w) }); });
    const ref = L.filter(l => l.fonte === 'sistema' && noPeriodo(smMaisMes(l.venc, 1)))
        .sort((a, b) => a.venc.localeCompare(b.venc) || a.hist.localeCompare(b.hist) || a.valor - b.valor);
    const nova = L.filter(naSemana), livre = new Set(nova), usadas = new Set(), contagem = {};
    const res = { ini, fim, ref, nova, faltam: [], talvez: [], soMes: [], naoFixas: [], parceladas: [], jaTem: [], copiadas: [] };
    const mesmaCat = (a, b) => smTexto(a.cat) === smTexto(b.cat);
    const melhor = (c, r, esp) => c.sort((x, y) => ((x.local === r.local ? 0 : 1) - (y.local === r.local ? 0 : 1))
        || Math.abs(smEntre(esp, x.venc)) - Math.abs(smEntre(esp, y.venc)) || Math.abs(x.valor - r.valor) - Math.abs(y.valor - r.valor))[0];
    const resto = [];
    ref.forEach(r => {
        const base = `${r.venc}|${r.k}|${r.valor.toFixed(2)}|${r.local || ''}`;
        contagem[base] = (contagem[base] || 0) + 1;
        r.id = base + '#' + contagem[base];
        const esp = smMaisMes(r.venc, 1);
        const ci = copias.findIndex((s, j) => !usadas.has(j) && s.copiaDe && s.copiaDe.venc === r.venc && smTexto(s.copiaDe.hist) === smTexto(r.hist) && Math.abs((+s.copiaDe.valor || 0) - r.valor) < 0.005);
        if (ci >= 0) {
            usadas.add(ci);
            const s = copias[ci], par = [...livre].find(x => (x.fonte === 'painel' && x.id === s.id)
                || (x.fonte === 'sistema' && x.venc === s.vencimento && Math.abs(x.valor - (+s.valorVenc || 0)) < 0.005 && smTexto(x.hist) === smTexto(s.historico)));
            if (par) livre.delete(par);
            res.copiadas.push({ r, esp, id: r.id, s });
            return;
        }
        const c = [...livre].filter(x => x.k === r.k);
        if (c.length) { const p = melhor(c, r, esp); livre.delete(p); res.jaTem.push({ r, esp, id: r.id, par: p }); return; }
        resto.push(r);
    });
    const resto2 = [];
    resto.forEach(r => { // nome quase igual, mesma categoria
        const esp = smMaisMes(r.venc, 1), c = [...livre].filter(x => mesmaCat(x, r) && smParecido(x.ws, r.ws));
        if (c.length) { const p = melhor(c, r, esp); livre.delete(p); res.jaTem.push({ r, esp, id: r.id, par: p, parecida: true }); } else resto2.push(r);
    });
    const nomeMes = s => SM_MESES[smData(s).getMonth()].toLowerCase();
    resto2.forEach(r => {
        const esp = smMaisMes(r.venc, 1), item = { r, esp, id: r.id };
        // se repete? Só conta o mesmo nome (o parecido serve só para não lançar em dobro)
        const iguais = L.filter(x => x !== r && x.k === r.k);
        // competência: um mês a mais. Só na compra parcelada (4X, 10X, "PARCELADO") ela pode ficar igual em todas as parcelas: segue a parcela anterior
        const vezes = /\b(\d{1,2})\s*X\b/.exec(smTexto(r.hist)), parcelada = !!vezes || /PARCELAD/.test(smTexto(r.hist));
        const ant = parcelada && iguais.filter(x => x.fonte === 'sistema' && x.cm && x.venc.slice(0, 7) < r.venc.slice(0, 7)).sort((a, b) => b.venc.localeCompare(a.venc))[0];
        item.compFixa = !!(ant && smTexto(ant.cm) === smTexto(r.cm) && +ant.ca === +r.ca);
        const regra = smRegraDe(r, regras);
        if (regra) return res.naoFixas.push(Object.assign(item, { motivo: 'Não é fixa: ' + regra }));
        if ((+r.pp || 1) > 1) return res.parceladas.push(Object.assign(item, { motivo: `Parcela ${r.p || '?'} de ${r.pp}: as próximas parcelas já ficam no sistema` }));
        // parcela escrita no começo do histórico ("1/2 PLACAS…"): a última não se repete; senão vem a próxima
        const pc = smParcelaHist(r.hist);
        if (pc && pc.k >= pc.n) return res.parceladas.push(Object.assign(item, { motivo: `Era a última parcela (${pc.k}/${pc.n})` }));
        const parecidas = L.filter(x => x !== r && x.k !== r.k && mesmaCat(x, r) && smParecido(x.ws, r.ws));
        // conta de toda semana (como a vigilância): apareceu em 4 das 5 semanas antes
        const semanas = new Set(iguais.concat([r]).filter(x => x.venc >= smMaisDias(r.venc, -35) && x.venc <= r.venc).map(x => smSemanaN(x.venc)));
        if (semanas.size >= 4) {
            if (iguais.some(x => x.venc >= smMaisDias(ini, -21) && x.venc < ini)) return res.faltam.push(Object.assign(item, { motivo: 'Conta de toda semana' }));
            const ult = iguais.concat([r]).filter(x => x.venc < ini).sort((a, b) => b.venc.localeCompare(a.venc))[0];
            return res.talvez.push(Object.assign(item, { motivo: `Era de toda semana, mas não aparece desde ${smDm(ult.venc)}` }));
        }
        const meses = [2, 3].filter(m => iguais.some(x => x.venc >= smMaisDias(smMaisMes(ini, -m), -5) && x.venc <= smMaisDias(smMaisMes(fim, -m), 5)));
        if (!meses.length && !(pc && pc.k < pc.n)) return res.soMes.push(Object.assign(item, { motivo: 'Só apareceu no mês passado' }));
        // já lançada perto da data, fora da semana (ex.: a energia que este mês vence um dia antes)
        const perto = iguais.concat(parecidas).filter(x => !naSemana(x) && Math.abs(smEntre(esp, x.venc)) <= 10)
            .sort((a, b) => Math.abs(smEntre(esp, a.venc)) - Math.abs(smEntre(esp, b.venc)))[0];
        if (perto) return res.talvez.push(Object.assign(item, { motivo: `Parece já estar no sistema em ${smDmy(perto.venc)} (${smBrl(perto.valor)}: ${perto.hist})`, perto }));
        if (!pc && parcelada) return res.talvez.push(Object.assign(item, { motivo: `Compra parcelada${vezes ? ` (${vezes[1]}X)` : ''}: confira se ainda tem parcela` }));
        res.faltam.push(Object.assign(item, { motivo: pc ? `Próxima parcela (${pc.k + 1}/${pc.n})` : meses.length > 1 ? 'Conta de todo mês' : `Também apareceu em ${nomeMes(smMaisMes(ini, -meses[0]))}` }));
    });
    return res;
}

// ===== a saída nova, copiada da conta do mês passado =====
function smCompetencia(r, venc, fixa) {
    const i = SM_MESES.findIndex(m => smTexto(m) === smTexto(r.cm));
    const t = i >= 0 && +r.ca > 2000 ? new Date(+r.ca, i + (fixa ? 0 : 1), 1) : smData(venc);
    return { mes: t.getMonth() + 1, ano: t.getFullYear() };
}
// regra do usuário (31/12/2026): conta rateada de Rharo/Rharoick, Kelem, Suany e Leonardo vai nas 8 lojas, sem a Matriz; as outras
// (Augusto, Gabriel…) vão nos 9 negócios
const SM_OITO = /\b(RHARO|RHAROICK|KELEM|SUANN?Y|LEONARDO)\b/;
function smRateio(hist, valor, locais, matriz) {
    const h = smSemAcento(hist), nomes = /\b8\s*LOJAS\b/i.test(h) || SM_OITO.test(h) ? locais.filter(l => l !== matriz) : locais.slice(); // "8 lojas" = todas menos a Matriz
    const n = nomes.length;
    if (!n) return [];
    const r = nomes.map(local => ({ local, perc: Math.round(10000 / n) / 100, valor: Math.floor(valor * 100 / n) / 100 }));
    r[n - 1].valor = smCent(valor - r.slice(0, -1).reduce((t, x) => t + x.valor, 0));
    r[n - 1].perc = smCent(100 - r.slice(0, -1).reduce((t, x) => t + x.perc, 0));
    return r;
}
function smForma(cat, lista) {
    const c = {};
    lista.forEach(s => { if (s.categoria === cat && s.forma) c[s.forma] = (c[s.forma] || 0) + 1; });
    const f = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
    return f ? f[0] : 'BOLETO';
}
const smPodeLancar = it => !!(it.r.rat || it.r.local) && !!it.r.cat;
const smMurilo = h => /CARTAO\s*MURILO/.test(smSemAcento(h));
// data do documento da conta nova: hoje. No Cartão Murilo, o dia da compra no mês da fatura (até o dia 25) ou no mês antes (26 em diante)
function smDataNova(it, hoje) {
    if (!smMurilo(it.r.hist)) return hoje;
    const dia = +String(it.r.doc || '').slice(8, 10) || 1, alvo = smMaisMes(it.esp.slice(0, 8) + '01', dia > 25 ? -1 : 0);
    return alvo.slice(0, 8) + String(Math.min(dia, new Date(+alvo.slice(0, 4), +alvo.slice(5, 7), 0).getDate())).padStart(2, '0');
}
// vencimento da conta nova: um mês depois do anterior. No Cartão Murilo, o dia da fatura
function smVencNovo(it, hoje) {
    const m = smMurilo(it.r.hist) && typeof sdVencMurilo === 'function' ? sdVencMurilo(smDataNova(it, hoje), it.r.hist) : '';
    return m || it.esp;
}
function smNovaSaida(it, e, L, hoje, ini, lista, matriz) {
    const r = it.r, valor = smCent(e.valor ?? r.valor), venc = e.venc || smVencNovo(it, hoje), hist = String(e.hist ?? smHistProx(r.hist)).trim(), comp = smCompetencia(r, venc, it.compFixa);
    const rateio = r.rat ? smRateio(hist, valor, L.locais, matriz) : [];
    return { data: smDataNova(it, hoje), numero: '0', valor, tipoPessoa: 'F', pessoaCod: '', pessoaNome: '', vendedor: r.vend || '', categoria: r.cat, categoriaMae: r.mae || L.cat[r.cat] || '',
        parcela: 1, parcelas: 1, forma: smForma(r.cat, lista), conta: r.conta || 'SANTANDER MATRIZ', historico: hist, vencimento: venc, numVenc: '', valorVenc: valor,
        paga: false, pagoDia: '', valorPago: 0, compMes: comp.mes, compAno: comp.ano, local: r.rat ? '' : (r.local || ''), ratear: !!r.rat, somenteLojas: !!r.rat,
        rateioPadrao: rateio.length === L.locais.length, rateio, previsto: false, repetir: false, repetirN: 0,
        origem: 'semana', semana: ini, copiaDe: { venc: r.venc, hist: r.hist, valor: r.valor } };
}

// ===== dados do relatório =====
function smRelatorioDados(rows, ini, fim) {
    const dias = {}, cmp = (a, b) => a.localeCompare(b, 'pt-BR');
    rows.forEach(r => {
        if (!(r.venc >= ini && r.venc <= fim) || !(r.valor > 0)) return;
        const d = dias[r.venc] || (dias[r.venc] = { d: r.venc, total: 0, cats: {} });
        const nome = smTitulo(r.cat || 'Sem categoria'), c = d.cats[nome] || (d.cats[nome] = { nome, total: 0, n: 0, itens: {} });
        const rot = smRotulo(r.hist) || nome, k = smTexto(rot), it = c.itens[k] || (c.itens[k] = { rotulo: rot, valor: 0, n: 0 });
        it.valor += r.valor; it.n++; c.total += r.valor; c.n++; d.total += r.valor;
    });
    const lista = Object.values(dias).sort((a, b) => a.d.localeCompare(b.d)).map(d => ({
        d: d.d, total: smCent(d.total), cats: Object.values(d.cats).sort((a, b) => cmp(a.nome, b.nome)).map(c => ({
            nome: c.nome, total: smCent(c.total), n: c.n,
            itens: Object.values(c.itens).sort((a, b) => cmp(a.rotulo, b.rotulo)).map(i => ({ rotulo: i.rotulo, valor: smCent(i.valor), n: i.n })) })) }));
    return { ini, fim, total: smCent(lista.reduce((t, d) => t + d.total, 0)), dias: lista };
}
// período que já vem escolhido no detalhamento: salário vence no dia 5, então só o dia 5; as outras categorias, a semana toda
function smPeriodoPadrao(cat, ini) {
    const fim = smMaisDias(ini, 6);
    if (smTexto(cat) === 'SALARIOS') for (let d = ini; d <= fim; d = smMaisDias(d, 1)) if (d.endsWith('-05')) return { de: d, ate: d };
    return { de: ini, ate: fim };
}
function smDetalheDados(rows, ini, fim, cat) {
    const locais = {}, cmp = (a, b) => a.localeCompare(b, 'pt-BR');
    rows.forEach(r => {
        if (!(r.venc >= ini && r.venc <= fim) || !(r.valor > 0) || smTexto(r.cat) !== smTexto(cat)) return;
        const nome = (r.local || r.loja1 || (r.rat ? 'Rateado' : 'Sem loja')) /* rateada: fica inteira na primeira loja, como no sistema */.toUpperCase(), l = locais[nome] || (locais[nome] = { nome, total: 0, itens: {} });
        const rot = smLimpo(r.hist).toUpperCase() || nome, k = smTexto(rot), it = l.itens[k] || (l.itens[k] = { rotulo: rot, valor: 0 });
        it.valor += r.valor; l.total += r.valor;
    });
    const lista = Object.values(locais).sort((a, b) => cmp(a.nome, b.nome)).map(l => ({ nome: l.nome, total: smCent(l.total),
        itens: Object.values(l.itens).sort((a, b) => cmp(a.rotulo, b.rotulo)).map(i => ({ rotulo: i.rotulo, valor: smCent(i.valor) })) }));
    return { ini, fim, cat: smTitulo(cat), total: smCent(lista.reduce((t, l) => t + l.total, 0)), locais: lista };
}

// =====================================================================
// IMAGEM DO RELATÓRIO (modelo azul dos relatórios que o usuário manda ao chefe)
// =====================================================================
const SM_FONTE = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const smF = (peso, tam, estilo) => `${estilo || ''} ${peso} ${tam}px ${SM_FONTE}`.trim();
const SMC = { padX: 22, topo: 64, cat: 38, item1: 34, item2: 60, nota: 32, base: 14, indent: 14 };
function smAleatorio(s) {
    return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function smCortar(x, t, larg) {
    if (x.measureText(t).width <= larg) return t;
    while (t.length > 1 && x.measureText(t + '…').width > larg) t = t.slice(0, -1);
    return t.trimEnd() + '…';
}
function smQuebrar(x, texto, larg, max) {
    const linhas = [];
    let atual = '';
    for (const p of String(texto).split(' ')) {
        const t = atual ? atual + ' ' + p : p;
        if (!atual || x.measureText(t).width <= larg) atual = t; else { linhas.push(atual); atual = p; }
    }
    if (atual) linhas.push(atual);
    if (linhas.length > max) { const resto = linhas.slice(max - 1).join(' '); linhas.length = max - 1; linhas.push(resto); }
    return linhas.map(l => smCortar(x, l, larg));
}
function smRet(x, X, Y, w, h, r) { x.beginPath(); x.roundRect ? x.roundRect(X, Y, w, h, r) : x.rect(X, Y, w, h); }
function smLogo() {
    return SM.logo || (SM.logo = new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = 'inovacell-logo.png?v=1'; }));
}
function smMedir(x, card, CW) {
    const IW = CW - 2 * SMC.padX, linhas = [];
    let h = SMC.topo;
    for (const l of card.linhas) {
        if (l.tipo !== 'item') { const a = l.tipo === 'cat' ? SMC.cat : SMC.nota; linhas.push(Object.assign({ h: a }, l)); h += a; continue; }
        x.font = smF(600, 19);
        const vw = x.measureText(smBrl(l.valor)).width;
        x.font = smF(400, 19);
        const partes = smQuebrar(x, l.texto, IW - SMC.indent - vw - 18, 2), a = partes.length > 1 ? SMC.item2 : SMC.item1;
        linhas.push(Object.assign({ h: a, partes }, l));
        h += a;
    }
    return { card, linhas, h: h + SMC.base };
}
function smFundo(x, W, H) {
    const g = x.createLinearGradient(0, 0, W * 0.45, H);
    g.addColorStop(0, '#071341'); g.addColorStop(0.45, '#0b1f5f'); g.addColorStop(0.8, '#1b1258'); g.addColorStop(1, '#130c3e');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    const brilho = (cx, cy, r, cor) => { const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r); rg.addColorStop(0, cor); rg.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = rg; x.fillRect(0, 0, W, H); };
    brilho(W * 0.9, 120, 600, 'rgba(147,51,234,0.42)');
    brilho(W * 0.02, H * 0.45, 640, 'rgba(37,99,235,0.30)');
    brilho(W * 0.12, H, 480, 'rgba(6,182,212,0.24)');
    brilho(W, H * 0.8, 560, 'rgba(168,85,247,0.26)');
    const rnd = smAleatorio(11);
    const rede = (n, x0, y0, x1, y1) => {
        const p = [...Array(n)].map(() => [x0 + rnd() * (x1 - x0), y0 + rnd() * (y1 - y0)]);
        x.lineWidth = 1;
        p.forEach((a, i) => p.map((b, j) => [j, Math.hypot(a[0] - b[0], a[1] - b[1])]).filter(([j]) => j !== i).sort((m, n) => m[1] - n[1]).slice(0, 3).forEach(([j, d]) => {
            x.strokeStyle = `rgba(196,181,253,${Math.max(0.05, 0.3 - d / 700).toFixed(3)})`;
            x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(p[j][0], p[j][1]); x.stroke();
        }));
        p.forEach(([px, py], i) => { x.fillStyle = i % 6 ? 'rgba(221,214,254,0.55)' : 'rgba(240,171,252,0.95)'; x.beginPath(); x.arc(px, py, i % 6 ? 1.7 : 2.8, 0, 7); x.fill(); });
    };
    rede(38, W * 0.6, 0, W, 360);
    rede(26, W * 0.64, H - 340, W, H);
    // chip com trilhas de circuito
    const cx = W / 2 + 30, cy = 74, s = 56;
    x.save();
    x.shadowColor = 'rgba(56,189,248,0.9)'; x.shadowBlur = 14; x.lineWidth = 2; x.strokeStyle = 'rgba(125,211,252,0.6)'; x.fillStyle = 'rgba(165,243,252,0.85)';
    const trilha = pts => { x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); pts.slice(1).forEach(p => x.lineTo(p[0], p[1])); x.stroke(); const f = pts[pts.length - 1]; x.beginPath(); x.arc(f[0], f[1], 3.2, 0, 7); x.fill(); };
    for (let i = 0; i < 4; i++) {
        const y = cy - s / 2 + 10 + i * 12, d = (i - 1.5) * 16;
        trilha([[cx - s / 2, y], [cx - s / 2 - 34 - i * 8, y], [cx - s / 2 - 58 - i * 8, y + d], [cx - s / 2 - 120 - i * 18, y + d]]);
        trilha([[cx + s / 2, y], [cx + s / 2 + 30 + i * 8, y], [cx + s / 2 + 52 + i * 8, y + d], [cx + s / 2 + 96 + i * 14, y + d]]);
    }
    for (let i = 0; i < 4; i++) { const X = cx - s / 2 + 10 + i * 12; trilha([[X, cy - s / 2], [X, cy - s / 2 - 22], [X + (i - 1.5) * 10, cy - s / 2 - 44], [X + (i - 1.5) * 10, -4]]); }
    const cg = x.createLinearGradient(cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2);
    cg.addColorStop(0, '#1d4ed8'); cg.addColorStop(1, '#6d28d9');
    x.shadowBlur = 30; x.fillStyle = cg; smRet(x, cx - s / 2, cy - s / 2, s, s, 9); x.fill();
    x.shadowBlur = 0; x.strokeStyle = 'rgba(165,243,252,0.95)'; x.stroke();
    x.fillStyle = 'rgba(191,219,254,0.35)'; smRet(x, cx - s / 4, cy - s / 4, s / 2, s / 2, 5); x.fill();
    const rg = x.createLinearGradient(cx + s / 2, 0, cx + s / 2 + 400, 0);
    rg.addColorStop(0, 'rgba(255,255,255,0.95)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    x.shadowColor = 'rgba(147,197,253,1)'; x.shadowBlur = 16; x.fillStyle = rg; x.fillRect(cx + s / 2 + 8, cy + 4, 400, 3);
    // trilhas no canto de baixo
    x.shadowBlur = 10; x.strokeStyle = 'rgba(56,189,248,0.45)'; x.fillStyle = 'rgba(125,211,252,0.8)';
    for (let i = 0; i < 5; i++) { const y = H - 40 - i * 22; trilha([[-4, y], [60 + i * 26, y], [84 + i * 26, y - 24], [150 + i * 30, y - 24]]); }
    x.restore();
}
function smCartao(x, X, Y, CW, m, corTitulo) {
    const h = m.h;
    x.save();
    x.shadowColor = 'rgba(56,189,248,0.55)'; x.shadowBlur = 22;
    const fg = x.createLinearGradient(0, Y, 0, Y + h);
    fg.addColorStop(0, 'rgba(230,239,255,0.95)'); fg.addColorStop(1, 'rgba(199,214,250,0.93)');
    x.fillStyle = fg; smRet(x, X, Y, CW, h, 18); x.fill();
    x.shadowBlur = 0;
    const bg = x.createLinearGradient(X, Y, X + CW, Y + h);
    bg.addColorStop(0, '#67e8f9'); bg.addColorStop(0.55, '#818cf8'); bg.addColorStop(1, '#c084fc');
    x.lineWidth = 2.5; x.strokeStyle = bg; smRet(x, X, Y, CW, h, 18); x.stroke();
    // enfeites: aba no meio de cima e de baixo, cantos e risquinhos
    x.fillStyle = bg;
    const aba = (yy, w, al) => { x.beginPath(); x.moveTo(X + CW / 2 - w / 2, yy); x.lineTo(X + CW / 2 + w / 2, yy); x.lineTo(X + CW / 2 + w / 2 - al, yy + al); x.lineTo(X + CW / 2 - w / 2 + al, yy + al); x.closePath(); x.fill(); };
    aba(Y - 1, CW * 0.36, 5);
    x.save(); x.translate(0, 2 * Y + h); x.scale(1, -1); aba(Y - 1, CW * 0.22, 4); x.restore();
    x.strokeStyle = 'rgba(56,189,248,0.95)'; x.lineWidth = 3;
    x.beginPath(); x.moveTo(X + 10, Y + 34); x.lineTo(X + 10, Y + 10); x.lineTo(X + 34, Y + 10); x.stroke();
    x.beginPath(); x.moveTo(X + CW - 10, Y + h - 34); x.lineTo(X + CW - 10, Y + h - 10); x.lineTo(X + CW - 34, Y + h - 10); x.stroke();
    x.fillStyle = 'rgba(30,41,59,0.28)';
    for (let i = 0; i < 4; i++) x.fillRect(X + CW - 64 + i * 9, Y + 8, 5, 3);
    // título e total
    const px = X + SMC.padX, dir = X + CW - SMC.padX;
    x.textBaseline = 'alphabetic';
    x.font = smF(800, 28); x.fillStyle = '#0b1330'; x.textAlign = 'right';
    const tot = smBrl(m.card.total), tw = x.measureText(tot).width;
    x.fillText(tot, dir, Y + 42);
    x.font = smF(700, 24); x.fillStyle = corTitulo; x.textAlign = 'left';
    x.fillText(smCortar(x, m.card.titulo, CW - 2 * SMC.padX - tw - 16), px, Y + 41);
    x.fillStyle = 'rgba(30,41,59,0.30)'; x.fillRect(px, Y + 54, CW - 2 * SMC.padX, 1.5);
    let y = Y + SMC.topo;
    m.linhas.forEach((l, i) => {
        if (l.tipo === 'cat') {
            x.font = smF(700, 21); x.fillStyle = '#0b1330';
            x.textAlign = 'right'; x.fillText(smBrl(l.valor), dir, y + 27);
            const vw = x.measureText(smBrl(l.valor)).width;
            x.textAlign = 'left'; x.fillText(smCortar(x, l.texto, CW - 2 * SMC.padX - vw - 14), px, y + 27);
        } else if (l.tipo === 'nota') {
            x.font = smF(400, 17, 'italic'); x.fillStyle = '#475569'; x.textAlign = 'left';
            x.fillText(smCortar(x, l.texto, CW - 2 * SMC.padX - SMC.indent), px + SMC.indent, y + 22);
        } else {
            x.font = smF(600, 19); x.fillStyle = '#1e293b'; x.textAlign = 'right';
            x.fillText(smBrl(l.valor), dir, y + 23);
            x.font = smF(400, 19); x.textAlign = 'left';
            l.partes.forEach((p, j) => x.fillText(p, px + SMC.indent, y + 23 + j * 26));
        }
        const prox = m.linhas[i + 1];
        if (prox && prox.tipo !== 'cat') { x.fillStyle = 'rgba(30,41,59,0.13)'; x.fillRect(px + (l.tipo === 'cat' ? 0 : SMC.indent), y + l.h - 1, CW - 2 * SMC.padX - (l.tipo === 'cat' ? 0 : SMC.indent), 1); }
        else if (prox) { x.fillStyle = 'rgba(30,41,59,0.2)'; x.fillRect(px, y + l.h - 1, CW - 2 * SMC.padX, 1); }
        y += l.h;
    });
    x.restore();
}
// opt: {rotulo, titulo, sub, total, rotuloTotal, cards:[{titulo,total,linhas}], rodape, corTitulo}
async function smImagem(opt) {
    const W = 1080, PAD = 44, GAP = 24, cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = W; cv.height = 10;
    const uma = opt.cards.length < 2, CW = uma ? W - 2 * PAD : (W - 2 * PAD - GAP) / 2;
    const med = opt.cards.map(c => smMedir(x, c, CW));
    // divide em duas colunas mantendo a ordem dos dias e equilibrando a altura
    let k = med.length;
    if (!uma) {
        let menor = Infinity;
        for (let i = 1; i < med.length; i++) {
            const a = med.slice(0, i).reduce((t, m) => t + m.h + GAP, 0), b = med.slice(i).reduce((t, m) => t + m.h + GAP, 0);
            if (Math.max(a, b) < menor) { menor = Math.max(a, b); k = i; }
        }
    }
    // cabeçalho: título e total na mesma linha se couber
    const tot = smBrl(opt.total);
    let tf = 50, mesma = !opt.sub;
    x.font = smF(800, 50);
    const totW = x.measureText(tot).width;
    if (mesma) {
        for (; tf >= 38; tf -= 2) { x.font = smF(700, tf); if (x.measureText(opt.titulo).width + totW + 36 <= W - 2 * PAD) break; }
        if (tf < 38) { mesma = false; tf = 46; }
    } else { for (tf = 46; tf > 34; tf -= 2) { x.font = smF(700, tf); if (x.measureText(opt.titulo).width <= W - 2 * PAD) break; } }
    const topo = mesma ? 292 : 352;
    const col = (lista, X) => { let y = topo; return lista.map(m => { const p = { m, X, Y: y }; y += m.h + GAP; return p; }); };
    const pos = uma ? col(med, PAD) : col(med.slice(0, k), PAD).concat(col(med.slice(k), PAD + CW + GAP));
    const fimCards = Math.max(topo, ...pos.map(p => p.Y + p.m.h));
    const H = fimCards + (opt.rodape ? 96 : 48);
    cv.height = H;
    smFundo(x, W, H);
    const logo = await smLogo();
    x.save(); x.shadowColor = 'rgba(0,0,0,0.45)'; x.shadowBlur = 18; x.shadowOffsetY = 4;
    if (logo) x.drawImage(logo, PAD, 40, Math.round(96 * logo.width / logo.height), 96);
    else { x.fillStyle = '#c62828'; smRet(x, PAD, 40, 244, 96, 20); x.fill(); x.shadowBlur = 0; x.fillStyle = '#fff'; x.font = smF(800, 40); x.textBaseline = 'middle'; x.fillText('INOVACELL', PAD + 22, 90); x.textBaseline = 'alphabetic'; }
    x.restore();
    if ('letterSpacing' in x) x.letterSpacing = '3px';
    x.font = smF(700, 21); x.fillStyle = '#7dd3fc'; x.textAlign = 'left'; x.fillText(opt.rotulo, PAD, 186);
    if ('letterSpacing' in x) x.letterSpacing = '0px';
    x.save(); x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 10;
    x.font = smF(700, tf); x.fillStyle = '#ffffff'; x.fillText(opt.titulo, PAD, 246);
    const ty = mesma ? 246 : 312, gt = x.createLinearGradient(W - PAD - totW, ty - 40, W - PAD, ty);
    gt.addColorStop(0, '#e0f2fe'); gt.addColorStop(0.5, '#93c5fd'); gt.addColorStop(1, '#c4b5fd');
    x.font = smF(400, 20); x.fillStyle = 'rgba(255,255,255,0.88)'; x.textAlign = 'right'; x.fillText(opt.rotuloTotal || 'Total a pagar', W - PAD, mesma ? 194 : ty - 50);
    x.font = smF(800, 50); x.fillStyle = gt; x.fillText(tot, W - PAD, ty);
    if (opt.sub) { x.textAlign = 'left'; x.font = smF(600, 30); x.fillStyle = '#bae6fd'; x.fillText(opt.sub, PAD, ty - 2); }
    x.restore();
    pos.forEach(p => smCartao(x, p.X, p.Y, CW, p.m, opt.corTitulo || '#312e81'));
    if (opt.rodape) {
        x.font = smF(600, 26); x.fillStyle = 'rgba(255,255,255,0.95)'; x.textAlign = 'right';
        x.shadowColor = 'rgba(0,0,0,0.4)'; x.shadowBlur = 8; x.fillText(opt.rodape, W - PAD, H - 40); x.shadowBlur = 0;
    }
    return cv;
}
function smRotuloSemana(ini, fim, hoje) { return ini > hoje ? 'PRÓXIMA SEMANA' : fim >= hoje ? 'ESTA SEMANA' : 'SEMANA'; }
function smOpcoesPagamentos(rel, soCat, hoje) {
    return { rotulo: smRotuloSemana(rel.ini, rel.fim, hoje), titulo: `Pagamentos de ${smDm(rel.ini)} a ${smDm(rel.fim)}`, total: rel.total,
        rodape: `Total Geral ${smBrl(rel.total)}`, corTitulo: '#312e81',
        cards: rel.dias.map(d => ({ titulo: `${smDiaSemana(d.d)} ${smDm(d.d)}`, total: d.total,
            linhas: d.cats.flatMap(c => [{ tipo: 'cat', texto: c.nome, valor: c.total }].concat(soCat ? []
                : c.itens.length > SM_MAX_ITENS ? [{ tipo: 'nota', texto: `${c.n} contas · detalhamento à parte` }]
                : c.itens.map(i => ({ tipo: 'item', texto: i.rotulo, valor: i.valor })))) })) };
}
function smOpcoesDetalhe(det, hoje, semana) {
    const sab = semana || det.ini, sex = semana ? smMaisDias(semana, 6) : det.fim, dentro = det.ini >= sab && det.fim <= sex;
    return { rotulo: dentro ? smRotuloSemana(sab, sex, hoje) : 'PERÍODO', titulo: `Detalhamento - ${det.cat}`, sub: det.ini === det.fim ? `Vencimento ${smDm(det.ini)}` : `${smDm(det.ini)} a ${smDm(det.fim)}`, total: det.total,
        rodape: `Total Geral ${smBrl(det.total)}`, corTitulo: '#6b21a8',
        cards: det.locais.map(l => ({ titulo: l.nome, total: l.total, linhas: l.itens.map(i => ({ tipo: 'item', texto: i.rotulo, valor: i.valor })) })) };
}

// =====================================================================
// TELA (aba "Contas da semana")
// =====================================================================
const smCobre = (d, ini, fim) => !!(d && d.de && d.ate && d.de <= smMaisDias(smMaisMes(ini, -1), -3) && d.ate >= fim);
function smEsperando() {
    const c = sdr.robo_semana_comando || {}, d = sdr.robo_semana_contas, st = sdr.robo_semana_status || {};
    if (!c.em || (d && d.pedido === c.em)) return false;
    if (st.pedido === c.em && (st.estado === 'erro' || st.estado === 'pronto')) return false;
    return Date.now() - Date.parse(c.em) < 20 * 60e3;
}
function smMudarSemana(n) { SM.ini = n ? smMaisDias(SM.ini || smSabado(sdHoje()), n) : smSabado(sdHoje()); SM.sel = {}; SM.edit = {}; renderSemana(true); }
function renderSemana(forcar) {
    if (!$('#abaSemana')) return;
    if (!SM.ini) SM.ini = smSabado(sdHoje());
    const ini = SM.ini, fim = smMaisDias(ini, 6), hoje = sdHoje(), d = sdr.robo_semana_contas, on = sdLigado(), rodando = sdRodando(), esperando = smEsperando();
    $('#smTitulo').textContent = `Sábado ${smDm(ini)} a sexta ${smDmy(fim)}`;
    $('#smRef').textContent = `Compara com o mês passado: ${smDm(smMaisMes(ini, -1))} a ${smDm(smMaisMes(fim, -1))}` + (ini > hoje ? ' · próxima semana' : fim >= hoje ? ' · semana atual' : '');
    $('#smHoje').classList.toggle('hide', ini === smSabado(hoje));
    $('#smBadge').className = 'robo-badge ' + (on ? 'ok' : 'erro');
    $('#smBadge').textContent = on ? (esperando || rodando ? 'Robô trabalhando' : sdTeste() ? 'Robô ligado (teste)' : 'Robô ligado') : 'Robô desligado';
    $('#smBuscar').disabled = rodando || esperando;
    const st = sdr.robo_semana_status || {}, c = sdr.robo_semana_comando || {}, e = $('#smEstado');
    let txt = '', cls = '';
    if (esperando) txt = '⏳ ' + (st.pedido === c.em && st.texto ? st.texto : 'Pedido enviado. O robô abre o Controle Celular e lê as contas (só leitura); leva uns 3 minutos.');
    else if (st.pedido && st.pedido === c.em && st.estado === 'erro') { txt = '❌ ' + st.texto; cls = 'erro'; }
    else if (d && d.em) txt = `Contas lidas do sistema em ${dataHoraRobo(d.em)} (vencimentos de ${smDmy(d.de)} a ${smDmy(d.ate)}).` + (smCobre(d, ini, fim) ? '' : ' Esta semana não está nessa leitura: toque em Buscar contas no sistema.');
    else txt = 'Ainda não há contas lidas do sistema. Toque em Buscar contas no sistema.';
    if (!on) txt += ' O robô está desligado: ao buscar ou lançar, ele liga sozinho no PC.';
    e.textContent = txt; e.className = 'robo-comando-status ' + cls;
    const regras = smRegras(), minhas = saidas.filter(s => s.origem === 'semana' && s.semana === ini);
    const sig = JSON.stringify([ini, d && d.em, regras, saidas.length, saidas.map(s => s.id + (s.alterado || '')).join(), JSON.stringify(sdr.robo_saidas_lancadas || {}).length, minhas.map(s => sdSituacao(s).k + sdNaFila(s.id))]);
    renderSmRegras(regras);
    if (!forcar && sig === SM.sig) return smRodape();
    const lista = $('#smLista');
    if (!forcar && lista.contains(document.activeElement)) return smRodape(); // não atrapalha quem está digitando
    SM.sig = sig;
    if (!smCobre(d, ini, fim)) {
        SM.cmp = null; SM.linhasSemana = [];
        lista.innerHTML = `<p class="robo-meta">${esperando ? 'Esperando o robô ler as contas do sistema…' : 'Toque em <b>Buscar contas no sistema</b>: o robô lê as contas do Controle Celular (sem lançar nada) e aqui aparecem as que faltam nesta semana.'}</p>`;
        $('#smListaResumo').textContent = '';
        renderSmRelatorio([]);
        return smRodape();
    }
    const sis = smLinhasSistema(d), pain = smLinhasPainel(saidas, sdr.robo_saidas_lancadas || {}, d.em, sdSituacao);
    const cmp = SM.cmp = smComparar(sis.concat(pain), ini, regras, saidas.filter(s => s.copiaDe));
    cmp.faltam.forEach(it => { if (!(it.id in SM.sel)) SM.sel[it.id] = smPodeLancar(it) && !it.r.forn; });
    const avisoHist = d.de > smMaisDias(smMaisMes(ini, -3), -5) ? ' Para saber melhor o que é conta fixa, busque de novo (o robô lê 3 meses para trás).' : '';
    $('#smListaResumo').textContent = `Mês passado (${smDm(smMaisMes(ini, -1))} a ${smDm(smMaisMes(fim, -1))}) teve ${cmp.ref.length} contas: ${cmp.jaTem.length + cmp.copiadas.length} já estão nesta semana, `
        + `${cmp.faltam.length} fixas faltando, ${cmp.talvez.length} para conferir e ${cmp.soMes.length + cmp.naoFixas.length + cmp.parceladas.length} que não precisam (abaixo).` + avisoHist;
    const principais = cmp.faltam.map(it => ['faltam', it]).concat(cmp.talvez.map(it => ['talvez', it]));
    const vencDe = it => (SM.edit[it.id] || {}).venc || smVencNovo(it, hoje);
    const dias = {};
    principais.forEach(([g, it]) => { (dias[vencDe(it)] = dias[vencDe(it)] || []).push([g, it]); });
    let h = principais.length ? '' : '<p class="robo-meta sm-vazio">✅ Nenhuma conta fixa faltando nesta semana.</p>';
    Object.keys(dias).sort().forEach(dia => {
        const its = dias[dia];
        h += `<div class="sm-dia"><b>${smDiaSemana(dia)} ${smDm(dia)}</b><span>${its.length} ${its.length > 1 ? 'contas' : 'conta'}</span></div>` + its.map(([g, it]) => smItemHtml(it, g)).join('');
    });
    h += smMinhasHtml(minhas);
    const grupo = (titulo, itens, g, nota) => itens.length ? `<details class="sm-grupo" data-g="${g}"${SM.aberto && SM.aberto[g] ? ' open' : ''} ontoggle="smAbrir(this)"><summary>${titulo} (${itens.length})</summary>${nota ? `<p class="robo-meta">${nota}</p>` : ''}${itens.map(it => smItemHtml(it, g)).join('')}</details>` : '';
    h += grupo('Só apareceram no mês passado', cmp.soMes, 'soMes', 'Não se repetiram nos meses antes. Marque só se for lançar de novo.')
        + grupo('Não são fixas', cmp.naoFixas, 'naoFixas', 'Pelas regras do quadro "Contas que não são fixas". Ainda dá para marcar e lançar.')
        + grupo('Parceladas', cmp.parceladas, 'parceladas', '')
        + (cmp.jaTem.length ? `<details class="sm-grupo" data-g="jaTem"${SM.aberto && SM.aberto.jaTem ? ' open' : ''} ontoggle="smAbrir(this)"><summary>Já estão nesta semana (${cmp.jaTem.length})</summary>${cmp.jaTem.map(j => `<div class="sm-ja"><span>${esc(j.r.hist)} <small>${smDm(j.r.venc)} · ${brl(j.r.valor)}</small></span><span>→ ${smDm(j.par.venc)} · ${brl(j.par.valor)}${j.par.fonte === 'painel' ? ' <span class="tag m">no painel</span>' : ''}${j.parecida ? ` <small title="${esc(j.par.hist)}">(parecida)</small>` : ''}</span></div>`).join('')}</details>` : '');
    lista.innerHTML = h;
    renderSmRelatorio(sis.concat(pain));
    smRodape();
}
function smAbrir(el) { SM.aberto = SM.aberto || {}; SM.aberto[el.dataset.g] = el.open; }
function smItemHtml(it, g) {
    const r = it.r, e = SM.edit[it.id] || {}, pode = smPodeLancar(it), marc = pode && !!SM.sel[it.id];
    const valor = e.valor ?? r.valor, venc = e.venc || smVencNovo(it, sdHoje()), hist = e.hist ?? smHistProx(r.hist), comp = smCompetencia(r, venc, it.compFixa);
    const onde = r.rat ? 'Rateada' : (r.local || 'sem loja');
    return `<div class="sm-item${marc ? ' on' : ''} ${g}" data-id="${esc(it.id)}">
      <input type="checkbox" class="sm-marca" ${marc ? 'checked' : ''} ${pode ? '' : 'disabled'} onchange="smMarcar(this)" aria-label="Lançar esta conta">
      <div class="sm-corpo">
        <input type="text" class="sm-hist" value="${esc(hist)}" oninput="smEditar(this,'hist')" aria-label="Histórico">
        <div class="sm-info">${esc(r.cat)} · ${esc(onde)}${r.vend ? ' · ' + esc(r.vend) : ''} · competência ${String(comp.mes).padStart(2, '0')}/${comp.ano} · mês passado: ${smDm(r.venc)}, ${brl(r.valor)}${r.pago ? ` (paga em ${smDm(r.pago)})` : ' (em aberto)'}</div>
        <div class="sm-motivo">${esc(it.motivo)}${pode ? '' : ' · Sem loja no sistema: use "Abrir na tela" para escolher.'}${r.forn ? ` · O fornecedor (${esc(r.forn)}) não vai: o robô precisa do código dele.` : ''}</div>
        <div class="sm-campos">
          <label>Valor<input type="number" step="0.01" min="0" class="sm-valor" value="${smCent(valor).toFixed(2)}" oninput="smEditar(this,'valor')"></label>
          <label>Vencimento<input type="date" class="sm-venc" value="${esc(venc)}" onchange="smEditar(this,'venc')"></label>
          <button type="button" class="sm-mini" onclick="smNaoFixa(this)">Não é fixa</button>
          <button type="button" class="sm-mini" onclick="smNaTela(this)">✏️ Abrir na tela</button>
        </div>
      </div>
    </div>`;
}
function smMinhasHtml(minhas) {
    if (!minhas.length) return '';
    const pend = minhas.filter(s => ['pendente', 'erro'].includes(sdSituacao(s).k) && !sdNaFila(s.id));
    return `<div class="sm-minhas"><div class="sm-dia"><b>Criadas por aqui para esta semana</b><span>${minhas.length}</span></div>`
        + minhas.map(s => `<div class="sm-ja"><span>${esc(s.historico)} <small>${smDm(s.vencimento)} · ${brl(s.valorVenc)}</small></span><span>${sdSituacaoTag(s)}</span></div>`).join('')
        + (pend.length ? `<button type="button" class="pri sm-pend" onclick="smLancarPendentes()" ${!sdRodando() ? '' : 'disabled'}>📤 Lançar ${pend.length} pendente(s) no sistema</button>` : '') + '</div>';
}
function smItem(id) { const c = SM.cmp; return c && [...c.faltam, ...c.talvez, ...c.soMes, ...c.naoFixas, ...c.parceladas].find(it => it.id === id); }
function smMarcar(cb) { const el = cb.closest('.sm-item'); SM.sel[el.dataset.id] = cb.checked; el.classList.toggle('on', cb.checked); smRodape(); }
function smEditar(inp, campo) {
    const id = inp.closest('.sm-item').dataset.id, e = SM.edit[id] = SM.edit[id] || {};
    e[campo] = campo === 'valor' ? sdNum(inp.value) : inp.value;
    if (campo === 'venc') { inp.blur(); renderSemana(true); } else smRodape();
}
function smSelecionados() { const c = SM.cmp; return c ? [...c.faltam, ...c.talvez, ...c.soMes, ...c.naoFixas, ...c.parceladas].filter(it => SM.sel[it.id] && smPodeLancar(it)) : []; }
function smRodape() {
    const sel = smSelecionados(), total = sel.reduce((t, it) => t + smCent((SM.edit[it.id] || {}).valor ?? it.r.valor), 0), on = sdLigado(), rod = sdRodando();
    $('#smLancar').disabled = !sel.length || rod;
    $('#smLancar').textContent = sel.length ? `📤 Lançar ${sel.length} conta(s) · ${brl(total)}` : '📤 Lançar as marcadas';
    $('#smLancarTxt').textContent = !sel.length ? 'Marque as contas que você quer lançar.' : rod ? 'O robô está ocupado; espere ele terminar.'
        : on ? (sdTeste() ? 'O robô está em modo TESTE: vai preencher e cancelar, sem gravar.' : 'Depois de confirmar, o robô lança no Controle Celular, sem lançar em dobro.')
        : 'O robô está desligado: ao confirmar, ele liga sozinho no PC e lança.';
}
function smNovaDe(it) { return smNovaSaida(it, SM.edit[it.id] || {}, sdListas(), sdHoje(), SM.ini, saidas, SD_MATRIZ); }
async function smLancar() {
    const itens = smSelecionados();
    if (!itens.length || !sb) return;
    const novas = itens.map(smNovaDe), ini = SM.ini, fim = smMaisDias(ini, 6);
    const ruim = novas.find(s => !(s.valorVenc > 0) || !s.historico || !s.vencimento);
    if (ruim) return alert(`Confira a conta "${ruim.historico || '(sem histórico)'}": falta valor, histórico ou vencimento.`);
    const fora = novas.filter(s => s.vencimento < ini || s.vencimento > fim), on = sdLigado() && !sdRodando(), total = novas.reduce((t, s) => t + s.valorVenc, 0);
    const lista = novas.slice(0, 14).map(s => `• ${smDm(s.vencimento)}  ${s.historico}  ${brl(s.valorVenc)}`).join('\n') + (novas.length > 14 ? `\n… e mais ${novas.length - 14}` : '');
    if (!confirm(`Lançar ${novas.length} conta(s), total ${brl(total)}?\n\n${lista}\n\n` + (on ? (sdTeste() ? 'O robô está em modo TESTE: vai preencher e cancelar, sem gravar.' : 'O robô lança agora no Controle Celular. Se achar a conta já lançada, ele não repete e pergunta.')
        : 'O robô está desligado: ele liga sozinho no PC e lança em seguida.') + (fora.length ? `\n\nAtenção: ${fora.length} com vencimento fora desta semana.` : ''))) return;
    const { data: ses } = await sb.auth.getSession();
    const agora = new Date().toISOString(), por = ses?.session?.user?.email || user.email || '';
    const comId = novas.map((s, i) => Object.assign({ id: 'sd' + Date.now().toString(36) + i.toString(36) + Math.random().toString(36).slice(2, 6) }, s, { criado: agora, por }));
    if (!await sdSalvarLista(l => l.concat(comId))) return;
    itens.forEach(it => { delete SM.sel[it.id]; delete SM.edit[it.id]; });
    await smEnviar(comId.map(s => s.id));
    renderSemana(true);
}
async function smLancarPendentes() {
    const pend = saidas.filter(s => s.origem === 'semana' && s.semana === SM.ini && ['pendente', 'erro'].includes(sdSituacao(s).k) && !sdNaFila(s.id));
    if (!pend.length || !sb || sdRodando()) return renderSemana(true);
    if (!confirm(`${sdTeste() ? 'TESTE (não grava): preencher e cancelar' : 'Lançar'} ${pend.length} conta(s) no Controle Celular?\n\nTotal: ${brl(pend.reduce((t, s) => t + sdNum(s.valorVenc), 0))}`)) return;
    await smEnviar(pend.map(s => s.id));
    renderSemana(true);
}
async function smEnviar(ids) {
    const em = new Date().toISOString(), v = { acao: 'lancar', ids, em, ligar: !sdLigado() };
    const { error } = await sb.from('app_state').upsert({ key: 'robo_saidas_comando', value: v, updated_at: em });
    if (error) return smMsg('❌ Não consegui mandar ao robô: ' + error.message, true);
    if (v.ligar) await ligarRobo('lancar_saidas');
    sdr.robo_saidas_comando = v;
    smMsg(`✅ ${ids.length} conta(s) enviada(s) ao robô às ${dataHoraRobo(em)}. Ele começa em alguns segundos; acompanhe aqui ou na aba Saídas.`);
    setTimeout(carregarSemana, 4000);
}
function smMsg(t, erro) { const e = $('#smLancarMsg'); e.textContent = t; e.className = 'robo-comando-status ' + (erro ? 'erro' : 'ok'); }
async function smBuscar() {
    if (!sb) return msg('Entre na sua conta.');
    if (sdRodando() || smEsperando()) return alert('O robô está ocupado. Espere ele terminar.');
    const ini = SM.ini, fim = smMaisDias(ini, 6), em = new Date().toISOString();
    const v = { acao: 'buscar', de: smMaisDias(smMaisMes(ini, -3), -5), ate: smMaisDias(fim, 12), em, ligar: !sdLigado() };
    const { error } = await sb.from('app_state').upsert({ key: 'robo_semana_comando', value: v, updated_at: em });
    if (error) return alert('Não consegui mandar o pedido: ' + error.message);
    if (v.ligar) await ligarRobo('lancar_saidas');
    sdr.robo_semana_comando = v;
    renderSemana(true);
    setTimeout(carregarSemana, 4000);
}
async function carregarSemana(forcar) {
    if (!sb || SM.nuvem) return;
    SM.nuvem = true;
    try {
        const { data, error } = await sb.from('app_state').select('key,value').in('key', [...SD_CHAVES, ...SM_CHAVES, 'saidas']);
        if (error) return;
        (data || []).forEach(r => {
            if (r.key === 'saidas') { if (!sdSalvando && !$('#dlgSaida').open) { saidas = Array.isArray(r.value) ? r.value : []; store.set('saidas', JSON.stringify(saidas)); } }
            else sdr[r.key] = r.value || {};
        });
        // a leitura do sistema é grande: só baixa de novo quando muda
        const { data: m } = await sb.from('app_state').select('updated_at').eq('key', 'robo_semana_contas').maybeSingle();
        if (m && (forcar || m.updated_at !== SM.contasEm || !sdr.robo_semana_contas)) {
            const { data: c } = await sb.from('app_state').select('value,updated_at').eq('key', 'robo_semana_contas').maybeSingle();
            if (c) { sdr.robo_semana_contas = c.value; SM.contasEm = c.updated_at; }
        }
        if (currentAba === 'semana') renderSemana();
    } finally { SM.nuvem = false; }
}

// ----- o que não é conta fixa -----
function renderSmRegras(regras) {
    const nome = { palavra: 'Palavra', categoria: 'Categoria', conta: 'Conta', exata: 'Só esta' };
    const h = regras.map((g, i) => `<span class="sm-chip"><small>${nome[g.tipo] || g.tipo}:</small> ${esc(g.tipo === 'exata' ? (g.rotulo || g.valor) : g.valor)}<button type="button" onclick="smRegraTirar(${i})" aria-label="Tirar a regra ${esc(g.valor)}" title="Tirar">×</button></span>`).join('') || '<span class="robo-meta">Nenhuma.</span>';
    if ($('#smRegras').innerHTML !== h) $('#smRegras').innerHTML = h;
}
async function smSalvarRegras(mudar) {
    let base = smRegras();
    if (sb) {
        const { data, error } = await sb.from('app_state').select('value').eq('key', 'semana_regras').maybeSingle();
        if (error) { alert('Não consegui ler as regras: ' + error.message); return false; }
        if (data && data.value && Array.isArray(data.value.naoFixas)) base = data.value.naoFixas;
    }
    const em = new Date().toISOString(), v = { naoFixas: mudar(base.map(g => Object.assign({}, g))), em };
    if (sb) {
        const { error } = await sb.from('app_state').upsert({ key: 'semana_regras', value: v, updated_at: em });
        if (error) { alert('Não consegui salvar: ' + error.message); return false; }
    }
    sdr.semana_regras = v;
    renderSemana(true);
    return true;
}
function smRegraTirar(i) {
    const g = smRegras()[i];
    if (!g || !confirm(`Tirar a regra "${g.tipo === 'exata' ? (g.rotulo || g.valor) : g.valor}"? As contas dela voltam a aparecer na lista.`)) return;
    smSalvarRegras(l => l.filter(x => !(x.tipo === g.tipo && x.valor === g.valor)));
}
function smRegraAdicionar() {
    const tipo = $('#smRegraTipoNova').value, valor = smSemAcento($('#smRegraValorNova').value).replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!valor) return $('#smRegraValorNova').focus();
    smSalvarRegras(l => l.some(x => x.tipo === tipo && smTexto(x.valor) === valor) ? l : l.concat([{ tipo, valor, em: new Date().toISOString() }]))
        .then(ok => { if (ok) $('#smRegraValorNova').value = ''; });
}
function smNaoFixa(btn) {
    const it = smItem(btn.closest('.sm-item').dataset.id);
    if (!it) return;
    SM.regraItem = it;
    const w = smPalavras(it.r.hist);
    $('#smRegraConta').textContent = `${it.r.hist} · ${it.r.cat} · ${brl(it.r.valor)}`;
    $('#smRegraPalavra').value = w[0] || '';
    $('#smRegraCat').textContent = it.r.cat;
    document.querySelector('input[name=smRegraTipo][value=palavra]').checked = true;
    $('#dlgSmRegra').showModal();
}
function smRegraSalvar() {
    const it = SM.regraItem, tipo = (document.querySelector('input[name=smRegraTipo]:checked') || {}).value;
    if (!it || !tipo) return;
    let g;
    if (tipo === 'palavra') {
        const p = smSemAcento($('#smRegraPalavra').value).replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (!p) return $('#smRegraPalavra').focus();
        g = { tipo, valor: p };
    } else if (tipo === 'categoria') g = { tipo, valor: it.r.cat };
    else g = { tipo: 'exata', valor: it.r.k, rotulo: it.r.hist };
    g.em = new Date().toISOString();
    smSalvarRegras(l => l.some(x => x.tipo === g.tipo && smTexto(x.valor) === smTexto(g.valor)) ? l : l.concat([g])).then(ok => { if (ok) $('#dlgSmRegra').close(); });
}
// abre a conta na tela SAÍDA - Incluir para mudar o que quiser; ao gravar, ela vira uma saída do painel ligada a esta conta
function smNaTela(btn) {
    const it = smItem(btn.closest('.sm-item').dataset.id);
    if (!it) return;
    const s = smNovaDe(it);
    window.sdExtraNova = { origem: s.origem, semana: s.semana, copiaDe: s.copiaDe };
    abrirSaida(null, s);
}

// ----- relatório -----
// Contas tiradas só do relatório/imagem (pedido do usuário em 23/12/2026: o chefe às vezes não quer ver uma conta).
// Não mexe no Controle Celular. Fica salvo por semana em app_state "semana_ocultas" ({ ini: [chaves] }), igual no celular e no PC.
function smChaveRel(r) { return `${r.venc}|${smTexto(r.cat || 'Sem categoria')}|${smTexto(smRotulo(r.hist) || smTitulo(r.cat || 'Sem categoria'))}`; }
function smOcultas() { const o = typeof sdr !== 'undefined' && sdr.semana_ocultas; return (o && Array.isArray(o[SM.ini])) ? o[SM.ini] : []; }
function smOculta(r, lista) { const k = smChaveRel(r), c = k.slice(0, k.lastIndexOf('|')) + '|*'; return lista.includes(k) || lista.includes(c); }
async function smOcultar(chave, tirar) {
    let base = {};
    if (sb) {
        const { data, error } = await sb.from('app_state').select('value').eq('key', 'semana_ocultas').maybeSingle();
        if (error) return alert('Não consegui ler: ' + error.message);
        if (data && data.value) base = data.value;
    } else if (sdr.semana_ocultas) base = Object.assign({}, sdr.semana_ocultas);
    const l = (base[SM.ini] || []).filter(k => k !== chave);
    if (!tirar) l.push(chave);
    if (l.length) base[SM.ini] = l; else delete base[SM.ini];
    if (sb) {
        const { error } = await sb.from('app_state').upsert({ key: 'semana_ocultas', value: base, updated_at: new Date().toISOString() });
        if (error) return alert('Não consegui salvar: ' + error.message);
    }
    sdr.semana_ocultas = base;
    renderSmRelatorio(SM.todasRel || []);
}
function smTirarRel(btn) { smOcultar(btn.dataset.k, false); }
function smVoltarRel(btn) { smOcultar(btn.dataset.k, true); }
function renderSmRelatorio(rows) {
    SM.todasRel = rows;
    const ini = SM.ini, fim = smMaisDias(ini, 6), ocultas = smOcultas(), daSemana = rows.filter(r => r.venc >= ini && r.venc <= fim && r.valor > 0);
    const na = daSemana.filter(r => !smOculta(r, ocultas)), tiradas = daSemana.filter(r => smOculta(r, ocultas));
    SM.linhasSemana = na;
    const rel = SM.rel = smRelatorioDados(na, ini, fim), pend = na.filter(r => r.fonte === 'painel').length;
    $('#smRelResumo').textContent = rel.dias.length ? `${na.length} contas com vencimento nesta semana, total ${brl(rel.total)}.` + (pend ? ` Inclui ${pend} do painel que o robô ainda vai lançar.` : '')
        : 'Nenhuma conta com vencimento nesta semana' + (smCobre(sdr.robo_semana_contas, ini, fim) ? '.' : ' (busque as contas no sistema).');
    $('#smGerar').disabled = !rel.dias.length;
    const chaveCat = (d, nome) => { const r = na.find(x => x.venc === d && smTitulo(x.cat || 'Sem categoria') === nome); return r ? `${d}|${smTexto(r.cat || 'Sem categoria')}|*` : ''; };
    const chaveIt = (d, nome, rot) => { const r = na.find(x => x.venc === d && smTitulo(x.cat || 'Sem categoria') === nome && smTexto(smRotulo(x.hist) || nome) === smTexto(rot)); return r ? smChaveRel(r) : ''; };
    const xis = k => k ? ` <button class="sm-tirar" data-k="${esc(k)}" onclick="smTirarRel(this)" title="Tirar do relatório (não apaga do sistema)">✕</button>` : '';
    $('#smRelTabela').innerHTML = (rel.dias.length ? `<p class="robo-meta">Toque no ✕ para tirar uma conta só do relatório e da imagem (ela continua no Controle Celular). Depois gere a imagem de novo.</p><table class="sm-rel"><tbody>${rel.dias.map(d => `<tr class="dia"><td>${smDiaSemana(d.d)} ${smDm(d.d)}</td><td class="num">${brl(d.total)}</td></tr>`
        + d.cats.map(c => `<tr class="cat"><td>${esc(c.nome)}${c.itens.length > SM_MAX_ITENS ? ` <small>(${c.n} contas; no relatório vira uma linha)</small>` : ''}${c.itens.length > SM_MAX_ITENS ? xis(chaveCat(d.d, c.nome)) : ''}</td><td class="num">${brl(c.total)}</td></tr>`
            + (c.itens.length > SM_MAX_ITENS ? '' : c.itens.map(i => `<tr class="it"><td>${esc(i.rotulo)}${xis(chaveIt(d.d, c.nome, i.rotulo))}</td><td class="num">${brl(i.valor)}</td></tr>`).join(''))).join('')).join('')}</tbody></table>` : '')
        + (ocultas.length ? `<div class="sm-tiradas"><b>Tiradas do relatório (${tiradas.length} ${tiradas.length === 1 ? 'conta' : 'contas'}, ${brl(smCent(tiradas.reduce((t, r) => t + r.valor, 0)))})</b>${ocultas.map(k => { const [d, , rot] = k.split('|'); const rs = daSemana.filter(r => smChaveRel(r) === k || (rot === '*' && k === smChaveRel(r).slice(0, smChaveRel(r).lastIndexOf('|')) + '|*')); const nome = rs[0] ? (rot === '*' ? smTitulo(rs[0].cat || '') + ' (todas)' : (smRotulo(rs[0].hist) || smTitulo(rs[0].cat || ''))) : rot; return `<div class="sm-ja"><span>${smDm(d)} · ${esc(nome)} <small>${brl(smCent(rs.reduce((t, r) => t + r.valor, 0)))}</small></span><button data-k="${esc(k)}" onclick="smVoltarRel(this)">Voltar</button></div>`; }).join('')}</div>` : '');
    const cats = {};
    na.forEach(r => { const k = r.cat || 'Sem categoria'; cats[k] = cats[k] || { n: 0, t: 0 }; cats[k].n++; cats[k].t += r.valor; });
    const sel = $('#smDetCat'), antes = sel.value, ops = Object.entries(cats).sort((a, b) => b[1].n - a[1].n || b[1].t - a[1].t);
    sel.innerHTML = ops.map(([k, v]) => `<option value="${esc(k)}">${esc(smTitulo(k))} (${v.n} · ${brl(v.t)})</option>`).join('');
    if (ops.some(([k]) => k === antes)) sel.value = antes;
    $('#smDetalhar').disabled = !ops.length;
    smDetPeriodo();
}
// ao trocar de categoria ou de semana volta o período padrão; o que o usuário escolher fica
function smDetPeriodo(mudou) {
    const cat = $('#smDetCat').value, k = SM.ini + '|' + cat, de = $('#smDetDe'), ate = $('#smDetAte');
    if (mudou) SM.detPer = { k, de: de.value, ate: ate.value };
    else if (!SM.detPer || SM.detPer.k !== k) SM.detPer = Object.assign({ k }, smPeriodoPadrao(cat, SM.ini));
    if (!mudou) { if (de.value !== SM.detPer.de) de.value = SM.detPer.de; if (ate.value !== SM.detPer.ate) ate.value = SM.detPer.ate; }
    const p = SM.detPer, l = smDetLinhas(cat, p.de, p.ate), d = sdr.robo_semana_contas;
    $('#smDetResumo').textContent = !cat ? '' : !p.de || !p.ate ? 'Escolha as duas datas.' : p.de > p.ate ? 'A data "De" está depois da data "Até".'
        : `${l.length} conta(s) neste período, total ${brl(smCent(l.reduce((t, r) => t + r.valor, 0)))}.` + (d && d.de && (p.de < d.de || p.ate > d.ate) ? ` O sistema só foi lido de ${smDmy(d.de)} a ${smDmy(d.ate)}.` : '');
}
function smDetLinhas(cat, de, ate) {
    const oc = Object.values(sdr.semana_ocultas || {}).filter(Array.isArray).flat();
    return !de || !ate ? [] : (SM.todasRel || []).filter(r => r.venc >= de && r.venc <= ate && r.valor > 0 && smTexto(r.cat || 'Sem categoria') === smTexto(cat) && !smOculta(r, oc));
}
async function smGerarImagem() {
    if (!SM.rel || !SM.rel.dias.length) return;
    const cv = await smImagem(smOpcoesPagamentos(SM.rel, $('#smSoCat').checked, sdHoje()));
    smMostrar(cv, `Pagamentos ${smDm(SM.rel.ini).replace('/', '-')} a ${smDm(SM.rel.fim).replace('/', '-')}.png`);
}
async function smGerarDetalhe() {
    const cat = $('#smDetCat').value;
    if (!cat) return;
    const { de, ate } = SM.detPer || {}, dm = s => smDm(s).replace('/', '-');
    if (!de || !ate || de > ate) return alert('Confira as datas do período.');
    const linhas = smDetLinhas(cat, de, ate).map(r => Object.assign({}, r, { cat: r.cat || cat }));
    if (!linhas.length) return alert('Nenhuma conta desta categoria com vencimento nesse período.');
    const det = smDetalheDados(linhas, de, ate, cat);
    const cv = await smImagem(smOpcoesDetalhe(det, sdHoje(), SM.ini));
    smMostrar(cv, `${smTitulo(cat)} ${dm(de)}${de === ate ? '' : ' a ' + dm(ate)}.png`);
}
function smMostrar(cv, nome) {
    cv.toBlob(blob => {
        if (!blob) return alert('Não consegui gerar a imagem.');
        if (SM.img) URL.revokeObjectURL(SM.img.url);
        SM.img = { blob, nome, url: URL.createObjectURL(blob) };
        $('#smImg').src = SM.img.url;
        $('#smBaixar').href = SM.img.url;
        $('#smBaixar').download = nome;
        const arq = new File([blob], nome, { type: 'image/png' });
        const compartilha = !!(navigator.canShare && navigator.canShare({ files: [arq] }));
        $('#smCompartilhar').classList.toggle('hide', !compartilha);
        $('#smImgNota').textContent = window.AppGestao && !compartilha ? 'No aplicativo, se Baixar não funcionar, abra o painel pelo Chrome para salvar ou compartilhar a imagem.' : '';
        $('#smCopiar').classList.toggle('hide', !(navigator.clipboard && window.ClipboardItem));
        $('#smImgBox').classList.remove('hide');
        $('#smImgBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 'image/png');
}
async function smCompartilhar() {
    if (!SM.img) return;
    try { await navigator.share({ files: [new File([SM.img.blob], SM.img.nome, { type: 'image/png' })], title: SM.img.nome.replace(/\.png$/, '') }); }
    catch (e) { if (e.name !== 'AbortError') alert('Não consegui compartilhar: ' + e.message); }
}
async function smCopiar() {
    if (!SM.img) return;
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': SM.img.blob })]); msg('✅ Imagem copiada. É só colar no WhatsApp.'); }
    catch (e) { alert('Não consegui copiar: ' + e.message); }
}

if (typeof document !== 'undefined' && document.getElementById('dlgSaida')) {
    document.getElementById('dlgSaida').addEventListener('close', () => { window.sdExtraNova = null; if (currentAba === 'semana') setTimeout(() => renderSemana(true), 0); });
}
