/* Lê o texto de um comprovante e a frase do chefe e sugere a saída inteira, pelo jeito como saídas parecidas já foram lançadas.
   Sem tela e sem internet: só contas e textos, para poder ser testado. Nenhum nome ou valor de verdade fica neste arquivo. */
(function (raiz) {
  'use strict';
  const MESES = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[ºª°]/g, '').replace(/\s+/g, ' ').trim();
  const VAZIAS = new Set('DE DA DO DAS DOS E A O AS OS EM NO NA NOS NAS PARA PRA PRO COM POR REF REFERENTE LOJA LJ UM UMA AO SR SRA MES'.split(' '));
  const SIGLA = { MANUEL: 'MANOEL', PEBA: 'PARAUAPEBAS', PGM: 'PARAGOMINAS', VT: 'VALE TRANSPORTE', VA: 'VALE ALIMENTACAO', VR: 'VALE ALIMENTACAO', ADIANTO: 'ADIANTAMENTO', ADT: 'ADIANTAMENTO', ADIANT: 'ADIANTAMENTO', SALARIAL: 'SALARIO', SALARIOS: 'SALARIO', COMBUSTIVEL: 'COMBUSTIVEL', GASOLINA: 'GASOLINA COMBUSTIVEL', LUZ: 'ENERGIA', PASSAGENS: 'PASSAGEM' };
  function palavras(t) {
    return norm(t).replace(/[^A-Z0-9 ]/g, ' ').split(' ').flatMap(p => (SIGLA[p] || p).split(' '))
      .filter(p => p.length > 1 && !VAZIAS.has(p) && !MESES.includes(p) && !/^\d+$/.test(p));
  }
  const dois = n => String(n).padStart(2, '0');
  const dataOk = (a, m, d) => { const x = new Date(a, m - 1, d, 12); return x.getMonth() === m - 1 && x.getDate() === d; };
  const numeroBR = t => Math.round(parseFloat(t.replace(/\./g, '').replace(',', '.')) * 100) / 100;

  /** Tira valor, data, recebedor e identificação do texto lido no print. */
  function lerComprovante(texto, hoje) {
    const linhas = String(texto || '').split(/\n+/).map(l => l.trim()).filter(Boolean), N = linhas.map(norm), r = { valor: 0, valorCerto: false, data: '', recebedor: '', id: '', banco: false };
    const RV = /(?:R\s*[$S5]\s*)(\d{1,3}(?:[. ]?\d{3})*,\d{2}|\d+,\d{2})(?!\d)/g, cand = [];
    linhas.forEach((l, i) => {
      for (const m of l.matchAll(RV)) {
        const v = numeroBR(m[1].replace(/ /g, '')); if (!(v > 0)) continue;
        const perto = (N[i - 1] || '') + ' ' + N[i]; let p = 1;
        if (/\bVALOR\b|\bTOTAL\b|VOCE PAGOU|TRANSFERENCIA|\bPAGO\b|ENVIAD/.test(perto)) p += 3;
        if (/TARIFA|SALDO|LIMITE|DESCONTO|JUROS|MULTA|ORIGINAL|ECONOMI|CASHBACK|PARCELA|FRETE/.test(N[i]) || (!/[A-Z]{4}/.test(N[i]) && /TARIFA|SALDO|LIMITE|DESCONTO|JUROS|MULTA|ORIGINAL/.test(N[i - 1] || ''))) p -= 4;
        cand.push({ v, p, i });
      }
    });
    if (cand.length) {
      cand.sort((a, b) => b.p - a.p || a.i - b.i); r.valor = cand[0].v;
      const bons = new Set(cand.filter(c => c.p === cand[0].p).map(c => c.v)); r.valorCerto = bons.size === 1 && cand[0].p >= 1;
    }
    const datas = [], por = (a, m, d, i) => { a = +a < 100 ? 2000 + +a : +a; if (a >= 2020 && a <= 2100 && dataOk(a, +m, +d)) datas.push({ ymd: a + '-' + dois(m) + '-' + dois(d), p: /PAGAMENTO|TRANSFER|REALIZAD|EFETUAD|DATA|\d{1,2}[:H]\d{2}/.test((N[i - 1] || '') + ' ' + N[i]) ? (/VENCIMENTO|AGENDAD/.test(N[i]) ? 0 : 2) : 1 }); };
    N.forEach((l, i) => {
      for (const m of l.matchAll(/(?:^|\D)(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2}|\d{2})(?!\d)/g)) por(m[3], m[2], m[1], i);
      for (const m of l.matchAll(/(\d{1,2})\s*(?:DE\s+|\/|-|\s)\s*(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)[A-Z]*\.?\s*(?:DE\s+|\/|-|,|\s)?\s*(20\d{2})/g)) por(m[3], MESES.findIndex(x => x.startsWith(m[2])) + 1, m[1], i);
    });
    const validas = datas.filter(d => !hoje || d.ymd <= hoje).sort((a, b) => b.p - a.p); if (validas.length) r.data = validas[0].ymd;
    r.banco = /COMPROVANTE|\bPIX\b|TRANSFERENCIA|PAGAMENTO (REALIZADO|EFETUADO)|AUTENTICACAO/.test(N.join(' '));
    const id = norm(texto).replace(/\s/g, '').match(/E\d{8}20\d{10}[A-Z0-9]{11}/); if (id) r.id = id[0];
    const ROT = /^(PARA|RECEBEDOR|FAVORECIDO|DESTINATARIO|DESTINO|QUEM RECEBEU|DADOS DO RECEBEDOR|BENEFICIARIO|NOME DO (FAVORECIDO|RECEBEDOR|BENEFICIARIO))\b[: ]*/;
    for (let i = 0; i < N.length && !r.recebedor; i++) {
      if (!ROT.test(N[i])) continue;
      for (const c of [N[i].replace(ROT, ''), N[i + 1], N[i + 2]]) {
        const n = (c || '').replace(/^NOME\b[: ]*/, '').trim();
        if (/^[A-Z][A-Z&.' -]{4,}$/.test(n) && n.split(' ').length >= 2 && !/CPF|CNPJ|BANCO|AGENCIA|CONTA|INSTITUICAO|CHAVE|DADOS/.test(n)) { r.recebedor = n; break; }
      }
    }
    return r;
  }

  /** Modelo: [historico, categoria, conta, local ou '*' quando rateado, vendedor, meses de diferença da competência, vezes, último dia] */
  function preparar(modelos) {
    const L = modelos.map(m => ({ h: m[0], cat: m[1], conta: m[2], local: m[3], vend: m[4], comp: m[5], n: m[6], ult: m[7], meu: !!m[8], t: [...new Set(palavras(m[0]))] }));
    const df = new Map(); L.forEach(m => m.t.forEach(p => df.set(p, (df.get(p) || 0) + 1)));
    const idx = new Map(); L.forEach((m, i) => m.t.forEach(p => { if (!idx.has(p)) idx.set(p, []); idx.get(p).push(i); }));
    return { L, idx, peso: p => Math.log(1 + L.length / (1 + (df.get(p) || 0))), todas: [...df.keys()] };
  }
  const umaLetra = (a, b) => { // troca, falta ou sobra de uma letra
    if (Math.abs(a.length - b.length) > 1) return false; let i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; } else { if (++d > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } } }
    return d + (a.length - i) + (b.length - j) <= 1;
  };
  function votos(lista, campo) {
    const v = new Map(); let t = 0; lista.forEach(x => { const k = x.m[campo]; v.set(k, (v.get(k) || 0) + x.s); t += x.s; });
    const o = [...v].sort((a, b) => b[1] - a[1]); return o.length ? { k: o[0][0], c: o[0][1] / t } : { k: undefined, c: 0 };
  }
  function parecidos(B, ps, hoje) {
    const pts = new Map(), tot = ps.reduce((s, p) => s + B.peso(p), 0) || 1;
    ps.forEach(p => (B.idx.get(p) || []).forEach(i => pts.set(i, (pts.get(i) || 0) + B.peso(p))));
    return [...pts].map(([i, s]) => { const m = B.L[i], mt = m.t.reduce((x, p) => x + B.peso(p), 0) || 1, sim = 2 * s / (tot + mt);
      const velho = Math.max(0, (Date.parse(hoje) - Date.parse(m.ult)) / 86400000 || 0);
      return { m, sim, s: Math.pow(sim, 4) * (1 + Math.log(1 + m.n) / 3) * Math.pow(0.5, velho / 180) * (m.meu ? 3 : 1) }; }).sort((a, b) => b.s - a.s);
  }

  /** listas: {categorias:{nome:mae}, locais:[], vendedores:[]}. Devolve {dados, duvida:[campos em amarelo], parecido}. */
  function sugerir(frase, comp, B, listas, hoje) {
    comp = comp || {}; const duvida = new Set(), limpa = norm(frase).replace(/[^A-Z0-9 ]/g, ' ');
    let ps = [...new Set(palavras(frase))].map(p => B.idx.has(p) || p.length < 5 ? p : B.todas.find(q => q.length >= 5 && umaLetra(p, q)) || p);
    const perto = parecidos(B, ps, hoje).slice(0, 25), melhor = perto[0];
    const cat = votos(perto, 'cat'), dia = comp.data || hoje, dados = { data: dia, vencimento: dia, pagoDia: dia };
    const existe = listas.categorias, nomeDireto = Object.keys(existe).filter(c => norm(c).length > 3 && (' ' + limpa + ' ').includes(' ' + norm(c) + ' ')).sort((a, b) => b.length - a.length)[0];
    if (cat.k && cat.k in existe && melhor.sim >= 0.3) { dados.categoria = cat.k; if (cat.c < 0.75 || melhor.sim < 0.45) duvida.add('categoria'); }
    else { dados.categoria = nomeDireto || ''; duvida.add('categoria'); }

    // Loja: a escrita na frase vale mais; depois, a da pessoa citada; por último, a das saídas parecidas
    const semLoja = l => palavras(l).filter(p => !['MATRIZ', 'BELEM', 'INOVACELL'].includes(p) || palavras(l).length === 1);
    const citadas = listas.locais.filter(l => { const w = l === 'INOVACELL MATRIZ' ? ['MATRIZ'] : semLoja(l); return w.length && w.every(p => ps.includes(p)); });
    const quem = new Map(); const lojaP = new Set(listas.locais.flatMap(l => palavras(l)));
    listas.vendedores.forEach(v => { const w = palavras(v), ac = w.filter(p => ps.includes(p) && !lojaP.has(p)); if (w[0] && ac.includes(w[0])) quem.set(v, ac.length); });
    const maxQ = Math.max(0, ...quem.values()), nomes = [...quem].filter(x => x[1] === maxQ).map(x => x[0]);
    const nomeP = ps.filter(p => nomes.some(v => palavras(v)[0] === p));
    const daPessoa = B.L.filter(m => nomes.includes(m.vend) || nomeP.some(p => m.t.includes(p))).map(m => ({ m, s: m.n * Math.pow(0.5, Math.max(0, (Date.parse(hoje) - Date.parse(m.ult)) / 86400000) / 60) * (m.cat === dados.categoria ? 2 : 1) * (m.meu ? 3 : 1) }));
    const lp = votos(daPessoa, 'local'), lg = votos(perto, 'local'), igual = melhor && melhor.sim > 0.95 ? votos(perto.filter(x => x.sim > 0.95), 'local') : null;
    const todasLojas = /\b(\d+|TODAS( AS)?|AS) LOJAS\b/.test(limpa), duvidosa = x => ({ k: x.k, c: 0 });
    let loc;
    if (todasLojas) loc = { k: '*', c: 1 };
    else if (citadas.length > 1) loc = duvidosa({ k: citadas[0] });
    else if (igual && igual.c >= 0.75) loc = citadas.length && igual.k !== citadas[0] ? duvidosa(igual) : igual;
    else if (citadas.length) { const x = votos(perto.filter(y => y.m.t.some(p => semLoja(citadas[0]).includes(p))), 'local'); loc = { k: citadas[0], c: !x.k || x.k === citadas[0] ? 1 : 0.5 }; }
    else if (daPessoa.length) loc = nomes.length > 1 ? { k: lp.k, c: lp.c * 0.8 } : lp;
    else loc = { k: lg.k, c: melhor && melhor.sim >= 0.75 ? lg.c : 0 };
    if (/\bPME\b/.test(limpa) && !citadas.length) loc.c *= 0.8;
    dados.ratear = loc.k === '*'; dados.local = loc.k && loc.k !== '*' ? loc.k : ''; if (!loc.k || loc.c < 0.8) duvida.add('local');

    // Vendedor só entra quando esse tipo de saída costuma ter vendedor
    const comVend = perto.filter(x => x.m.cat === dados.categoria), usa = comVend.length ? comVend.filter(x => x.m.vend).reduce((s, x) => s + x.s, 0) / comVend.reduce((s, x) => s + x.s, 0) : 0;
    dados.vendedor = ''; if (nomes.length && usa >= 0.5) { if (nomes.length === 1) dados.vendedor = nomes[0]; else { const v = votos(daPessoa.filter(x => x.m.vend), 'vend'); dados.vendedor = nomes.includes(v.k) && v.c > 0.75 ? v.k : ''; duvida.add('vendedor'); } }

    const ct = votos(perto, 'conta'); dados.conta = comp.banco || !ct.k || melhor.sim < 0.45 ? 'SANTANDER MATRIZ' : ct.k; if (!comp.banco && ct.c < 0.8) duvida.add('conta');
    if (comp.banco && ct.k && ct.k !== 'SANTANDER MATRIZ' && ct.k !== 'CAIXA' && ct.c > 0.8 && melhor.sim > 0.6) { dados.conta = ct.k; duvida.add('conta'); }
    const cp = votos(perto, 'comp'); let m = +dia.slice(5, 7), a = +dia.slice(0, 4), dif = melhor && melhor.sim >= 0.45 && cp.c >= 0.6 ? cp.k : 0;
    if (!melhor || melhor.sim < 0.45 || cp.c < 0.85) duvida.add('competencia');
    const mesDito = MESES.findIndex(x => (' ' + limpa + ' ').includes(' ' + x + ' '));
    if (mesDito >= 0) { if (mesDito + 1 > m + 1) a--; m = mesDito + 1; duvida.delete('competencia'); } else { m += dif; if (m < 1) { m += 12; a--; } if (m > 12) { m -= 12; a++; } }
    dados.compMes = m; dados.compAno = a;

    const vf = String(frase || '').match(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})(?!\d)|R\$\s*(\d+(?:\.\d{3})*)(?![\d,])/i);
    dados.valor = comp.valor || (vf ? numeroBR(vf[1] || vf[2]) : ''); if (!dados.valor || (comp.valor && !comp.valorCerto)) duvida.add('valor');
    if (!comp.data) duvida.add('data');
    dados.valorVenc = dados.valorPago = dados.valor; dados.paga = true; if (!comp.banco) duvida.add('paga');
    dados.historico = String(frase || '').replace(vf ? vf[0] : /$^/, ' ').replace(/\s+/g, ' ').replace(/^[\s\-:.,]+|[\s\-:.,]+$/g, '').toUpperCase().slice(0, 200); if (!dados.historico) duvida.add('historico');
    return { dados, duvida: [...duvida], parecido: melhor && melhor.sim >= 0.45 ? melhor.m.h : '' };
  }

  /** Num print da conversa, acha a linha que parece a frase do chefe (a que mais lembra uma saída antiga). */
  function acharFrase(texto, B) {
    let m = { s: 0, l: '' };
    String(texto || '').split(/\n+/).forEach(l => {
      const c = l.replace(/\b\d{1,2}:\d{2}\b.*$/, '').replace(/[^\p{L}\p{N} .,\/-]/gu, ' ').replace(/\s+/g, ' ').trim(), n = norm(c);
      if (n.length < 5 || n.length > 90 || /COMPROVANTE|RECEBEDOR|FAVORECIDO|AGENCIA|INSTITUICAO|AUTENTICACAO|TRANSACAO|\bCPF\b|\bCNPJ\b|\bBANCO\b|\bPIX\b|R\$|\bVALOR\b|REALIZAD|\bDATA\b|\bCONTA\b/.test(n)) return;
      const ps = [...new Set(palavras(c))]; if (!ps.length) return;
      const t = parecidos(B, ps, '2100-01-01').reduce((x, y) => Math.max(x, y.sim), 0), s = t * Math.min(1, 0.5 + ps.length / 4);
      if (s > m.s) m = { s, l: c };
    });
    return m.s >= 0.45 ? m.l : '';
  }
  /** Saída do painel que parece ser a mesma: mesmo código do Pix, ou mesmo valor em dias próximos. */
  function repetida(d, id, saidas) {
    return saidas.find(s => (id && s.idPix === id)) || saidas.find(s => Number(s.valorVenc) === Number(d.valor) && Math.abs(Date.parse(s.pagoDia || s.vencimento) - Date.parse(d.data)) <= 3 * 86400000
      && (norm(s.historico) === norm(d.historico) || palavras(s.historico).some(p => palavras(d.historico).includes(p)))) || null;
  }
  /** As saídas já cadastradas no painel também ensinam, com peso maior. */
  const doPainel = saidas => saidas.filter(s => s.historico && s.categoria).map(s => { const v = String(s.vencimento || s.data); return [s.historico, s.categoria, s.conta, s.ratear ? '*' : s.local, s.vendedor || '', Math.max(-2, Math.min(2, (s.compAno * 12 + +s.compMes) - (+v.slice(0, 4) * 12 + +v.slice(5, 7)))) || 0, 1, v, 1]; });
  raiz.SaidaPrint = { norm, palavras, lerComprovante, preparar, sugerir, acharFrase, repetida, doPainel };
})(typeof module !== 'undefined' ? module.exports : window);
