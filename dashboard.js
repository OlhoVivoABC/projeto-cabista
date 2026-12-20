"use strict";

// ======================================================
// PROJETO CABISTA — DASHBOARDS (BI)
// FAC, técnicos, cabistas, AT, cluster, tipo de falha e status
// ======================================================

const firebaseConfig = {
    apiKey: "AIzaSyBBxp4rFHT67f68dh8VKEzaTVHIwAsEHUY",
    authDomain: "projeto-cabista-abc-mogi.firebaseapp.com",
    projectId: "projeto-cabista-abc-mogi",
    storageBucket: "projeto-cabista-abc-mogi.firebasestorage.app",
    messagingSenderId: "1088680332633",
    appId: "1:1088680332633:web:2163f9d686ead7c7c05048",
};

const GESTORES_AUTORIZADOS = new Set(["UqOz2IJB9FQHZNf2C8DRIWrd1Ms2"]);
const TOP = 10;

if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();
const SC = window.StatusCabista;

let ocorrencias = [];
let cancelar = null;
const expandido = {};
const $ = id => document.getElementById(id);

// ------------------------------------------------------
// Utilitários
// ------------------------------------------------------

function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function paraMs(v) {
    if (!v) return null;
    if (typeof v.toMillis === "function") return v.toMillis();
    if (v instanceof Date) return v.getTime();
    if (typeof v === "number") return v;
    const s = String(v).trim();
    const iso = Date.parse(s);
    if (!isNaN(iso) && /\d{4}-\d{2}-\d{2}/.test(s)) return iso;
    const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[,\s]*(\d{1,2})?:?(\d{2})?:?(\d{2})?/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    return isNaN(iso) ? null : iso;
}

function aberturaMs(item) {
    return paraMs(item.criadoEm) || paraMs(item.dataHora) || paraMs(item.data_hora);
}

// FAC completa = CNL + AT + "_" + cabo + "-F#" + primária (ex.: 11185DD_08-F#59)
function fac(item) { return SC.fac(item); }

function texto(v, vazio) {
    const t = String(v ?? "").trim();
    return t || vazio;
}

function fmtNum(n) { return Number(n).toLocaleString("pt-BR"); }

function fmtMin(min) {
    if (min == null || !isFinite(min)) return "—";
    const m = Math.round(min);
    if (m < 60) return m + " min";
    return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0") + " min";
}

// ------------------------------------------------------
// Login (somente Gestão)
// ------------------------------------------------------

document.addEventListener("DOMContentLoaded", () => {
    $("form-login").addEventListener("submit", async ev => {
        ev.preventDefault();
        $("login-erro").textContent = "";
        $("btn-login").disabled = true;
        try {
            await auth.signInWithEmailAndPassword($("login-email").value.trim(), $("login-senha").value);
            $("login-senha").value = "";
        } catch (e) {
            $("login-erro").textContent = "Não foi possível entrar. Confira o e-mail e a senha.";
        } finally {
            $("btn-login").disabled = false;
        }
    });
    $("btn-sair").addEventListener("click", () => auth.signOut());
    ["f-periodo", "f-cluster", "f-at"].forEach(id => $(id).addEventListener("change", renderizar));
    auth.onAuthStateChanged(iniciar);
});

function iniciar(usuario) {
    if (cancelar) { cancelar(); cancelar = null; }
    $("app").hidden = true;
    $("tela-login").hidden = true;
    if (!usuario || usuario.isAnonymous) { $("tela-login").hidden = false; return; }
    if (!GESTORES_AUTORIZADOS.has(usuario.uid)) {
        auth.signOut();
        $("tela-login").hidden = false;
        $("login-erro").textContent = "Os Dashboards são exclusivos da Gestão.";
        return;
    }
    $("app").hidden = false;
    $("usuario-logado").textContent = usuario.email || "";
    SC.carregarCNL(db, true).then(() => { if (ocorrencias.length) renderizar(); });
    cancelar = db.collection("ocorrencias").onSnapshot(snap => {
        ocorrencias = snap.docs.map(d => ({ docId: d.id, ...d.data() }));
        preencherFiltros();
        renderizar();
    }, erro => {
        console.error(erro);
        $("info").textContent = "Não foi possível carregar as ocorrências.";
    });
}

// ------------------------------------------------------
// Filtros
// ------------------------------------------------------

function preencherFiltros() {
    const preencher = (id, valores, rotuloTodos) => {
        const sel = $(id);
        const atual = sel.value;
        const lista = [...new Set(valores.filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
        sel.innerHTML = `<option value="">${rotuloTodos}</option>` +
            lista.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
        sel.value = lista.includes(atual) ? atual : "";
    };
    preencher("f-cluster", ocorrencias.map(i => String(i.cluster || "").trim()), "Todos os clusters");
    preencher("f-at", ocorrencias.map(i => String(i.at || "").trim().toUpperCase()), "Todas as ATs");
}

function baseFiltrada() {
    const dias = Number($("f-periodo").value);
    const cluster = $("f-cluster").value;
    const at = $("f-at").value;
    let desde = 0;
    if (dias === 1) { const d = new Date(); d.setHours(0, 0, 0, 0); desde = d.getTime(); }
    else if (dias > 1) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (dias - 1)); desde = d.getTime(); }
    return ocorrencias.filter(i => {
        if (desde) { const a = aberturaMs(i); if (!a || a < desde) return false; }
        if (cluster && String(i.cluster || "").trim() !== cluster) return false;
        if (at && String(i.at || "").trim().toUpperCase() !== at) return false;
        return true;
    });
}

// ------------------------------------------------------
// Renderização
// ------------------------------------------------------

function contar(base, chaveFn) {
    const mapa = new Map();
    base.forEach(i => { const k = chaveFn(i); mapa.set(k, (mapa.get(k) || 0) + 1); });
    return [...mapa.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "pt-BR"));
}

function ranking(idAlvo, linhas, total, opcoes = {}) {
    const alvo = $(idAlvo);
    if (!linhas.length) { alvo.innerHTML = '<div class="vazio">Sem dados no período.</div>'; return; }
    const aberto = !!expandido[idAlvo];
    const mostrar = aberto ? linhas : linhas.slice(0, TOP);
    const maior = linhas[0][1] || 1;
    const lider = linhas[0];
    alvo.innerHTML = `
        ${opcoes.destaque ? `<div class="destaque">${opcoes.destaque(lider)}</div>` : ""}
        <table class="ranking" aria-label="${esc(opcoes.rotulo || "")}">
        <tbody>${mostrar.map(([nome, n], idx) => {
            const pct = total ? (n / total * 100) : 0;
            const cor = opcoes.cor ? opcoes.cor(nome) : "";
            return `<tr data-tt="${esc(nome)}: ${fmtNum(n)} (${pct.toFixed(1).replace(".", ",")}% do período)">
                <td class="pos">${idx + 1}º</td>
                <td class="rot" title="${esc(nome)}">${esc(nome)}</td>
                <td class="bar"><div class="trilho"><div class="preench" style="width:${Math.max(1, n / maior * 100)}%;${cor ? "background:" + cor : ""}"></div></div></td>
                <td class="val">${fmtNum(n)}</td>
                <td class="pct">${pct.toFixed(0)}%</td>
            </tr>`;
        }).join("")}</tbody></table>
        ${linhas.length > TOP ? `<button type="button" class="mais" data-alvo="${idAlvo}">${aberto ? "Mostrar só o top " + TOP : "Ver todos (" + linhas.length + ")"}</button>` : ""}`;
    const botao = alvo.querySelector(".mais");
    if (botao) botao.addEventListener("click", () => { expandido[idAlvo] = !aberto; renderizar(); });
    ligarDicas(alvo);
}

function kpis(base) {
    const por = s => base.filter(i => SC.normalizar(i.status) === s).length;
    const grupo = g => base.filter(i => SC.grupo(i.status) === g).length;
    const fechados = por("Fechado");
    const itens = [
        ["Aberturas no período", base.length],
        ["Em Triagem Vivo", por("Pendente")],
        ["Reprovados na triagem", por("Reprovado")],
        ["Aguardando despacho", por("Em aberto") + por("Aprovado")],
        ["Com Cabista", grupo("Com Cabista")],
        ["Aberto suspeita", por("Aberto suspeita")],
        ["Não produtiva", por("Não produtiva")],
        ["Fechados", fechados],
        ["Taxa de fechamento", base.length ? Math.round(fechados / base.length * 100) + "%" : "—"]
    ];
    $("kpis").innerHTML = itens.map(([r, v]) =>
        `<div class="kpi"><div class="v">${typeof v === "number" ? fmtNum(v) : esc(v)}</div><div class="r">${esc(r)}</div></div>`).join("");
}

function tabelaCabistas(base) {
    const mapa = new Map();
    base.forEach(i => {
        const nome = String(i.etaCabistaNome || "").trim();
        if (!nome || i.etaCabistaId === SC.SUSPEITAS.id) {
            // suspeita: conta para o cabista de origem
            const origem = String(i.etaCabistaOrigemNome || "").trim();
            if (!origem) return;
            if (!mapa.has(origem)) mapa.set(origem, { total: 0, fechados: 0, np: 0, susp: 0, andamento: 0, tempos: [] });
            const r = mapa.get(origem);
            r.total++; r.susp++;
            return;
        }
        if (!mapa.has(nome)) mapa.set(nome, { total: 0, fechados: 0, np: 0, susp: 0, andamento: 0, tempos: [] });
        const r = mapa.get(nome);
        const s = SC.normalizar(i.status);
        r.total++;
        if (s === "Fechado") {
            r.fechados++;
            const ini = paraMs(i.etaDespachadoEm);
            const fim = paraMs(i.etaFimEm) || paraMs(i.encerradoEm);
            if (ini && fim && fim > ini) r.tempos.push((fim - ini) / 60000);
        } else if (s === "Não produtiva") r.np++;
        else if (SC.grupo(s) === "Com Cabista") r.andamento++;
    });
    const linhas = [...mapa.entries()].map(([nome, r]) => ({
        nome, ...r,
        medio: r.tempos.length ? r.tempos.reduce((a, b) => a + b, 0) / r.tempos.length : null,
        efic: (r.fechados + r.np) ? r.fechados / (r.fechados + r.np) * 100 : null
    })).sort((a, b) => b.fechados - a.fechados || (a.medio ?? 1e9) - (b.medio ?? 1e9) || b.total - a.total);

    const alvo = $("t-cabista");
    if (!linhas.length) { alvo.innerHTML = '<div class="vazio">Nenhum caso despachado a cabista no período.</div>'; return; }
    const lider = linhas[0];
    alvo.innerHTML = `
        <div class="destaque">🏆 Mais produtivo: <b>${esc(lider.nome)}</b> — ${fmtNum(lider.fechados)} fechado(s)${lider.medio != null ? ", tempo médio de " + fmtMin(lider.medio) : ""}</div>
        <div style="overflow:auto"><table class="tabela">
        <thead><tr><th>#</th><th>Cabista</th><th class="n">Recebidos</th><th class="n">Fechados</th><th class="n">Não produtivas</th><th class="n">Suspeitas abertas</th><th class="n">Em andamento</th><th class="n">Tempo médio</th><th class="n" title="Fechados ÷ (Fechados + Não produtivas)">Efetividade</th></tr></thead>
        <tbody>${linhas.map((l, i) => `<tr>
            <td>${i + 1}º</td><td>${esc(l.nome)}</td>
            <td class="n">${fmtNum(l.total)}</td><td class="n">${fmtNum(l.fechados)}</td>
            <td class="n">${fmtNum(l.np)}</td><td class="n">${fmtNum(l.susp)}</td><td class="n">${fmtNum(l.andamento)}</td>
            <td class="n">${fmtMin(l.medio)}</td><td class="n">${l.efic == null ? "—" : Math.round(l.efic) + "%"}</td>
        </tr>`).join("")}</tbody></table></div>`;
}

function renderizar() {
    const base = baseFiltrada();
    const total = base.length;
    $("info").textContent = `${fmtNum(total)} acionamento(s) no filtro · atualizado ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
    kpis(base);

    ranking("r-fac", contar(base, i => fac(i) || "(sem cabo/primária)"), total, {
        rotulo: "FACs com mais aberturas",
        destaque: ([n, v]) => `FAC com mais aberturas: <b>${esc(n)}</b> (${fmtNum(v)})`
    });
    ranking("r-tecnico", contar(base, i => texto(i.nome, "(sem nome)")), total, {
        rotulo: "Técnicos que mais abrem",
        destaque: ([n, v]) => `Quem mais abre: <b>${esc(n)}</b> (${fmtNum(v)} solicitações)`
    });
    tabelaCabistas(base);
    ranking("r-at", contar(base, i => texto(String(i.at || "").toUpperCase(), "(sem AT)")), total, { rotulo: "Volume por AT" });
    ranking("r-cluster", contar(base, i => texto(i.cluster, "(sem cluster)")), total, { rotulo: "Volume por cluster" });
    ranking("r-falha", contar(base, i => texto(i.tipoFalha, "(não informado)")), total, {
        rotulo: "Tipos de falha",
        destaque: ([n, v]) => `Maior tipo de falha: <b>${esc(n)}</b> (${fmtNum(v)})`
    });
    // Status na ordem do fluxo, com as cores dos status e o nome sempre escrito
    const porStatus = SC.LISTA.map(s => [s.nome, base.filter(i => SC.normalizar(i.status) === s.nome).length, s])
        .filter(x => x[1] > 0);
    const maior = Math.max(1, ...porStatus.map(x => x[1]));
    $("r-status").innerHTML = porStatus.length ? `<table class="ranking"><tbody>${porStatus.map(([r, n, s]) => `
        <tr data-tt="${esc(SC.rotulo(r))}: ${fmtNum(n)}"><td class="pos">${s.icone}</td><td class="rot" title="${esc(r)}">${esc(r)}</td>
        <td class="bar"><div class="trilho"><div class="preench" style="width:${n / maior * 100}%;background:${s.fundo};outline:1px solid ${s.borda}"></div></div></td>
        <td class="val">${fmtNum(n)}</td><td class="pct">${total ? Math.round(n / total * 100) : 0}%</td></tr>`).join("")}</tbody></table>`
        : '<div class="vazio">Sem dados no período.</div>';
    ligarDicas($("r-status"));
    if (window.BasesExternas) window.BasesExternas.atualizar(base, ocorrencias);
}

// Dica ao passar o mouse sobre a linha (área maior que a barra)
function ligarDicas(raiz) {
    const tt = $("tt");
    raiz.querySelectorAll("tr[data-tt]").forEach(tr => {
        tr.addEventListener("mousemove", ev => {
            tt.textContent = tr.dataset.tt;
            tt.hidden = false;
            tt.style.left = Math.min(ev.clientX + 12, window.innerWidth - 290) + "px";
            tt.style.top = (ev.clientY + 14) + "px";
        });
        tr.addEventListener("mouseleave", () => { tt.hidden = true; });
    });
}
