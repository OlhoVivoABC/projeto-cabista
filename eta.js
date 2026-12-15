"use strict";

// ======================================================
// PROJETO CABISTA — ETA DO CABISTA
// Painel de despacho: casos pendentes -> caixa de cada cabista
// Status: Em aberto (pendente) · Com Cabista (Na agenda, Em deslocamento,
//         No local, Em testes) · Não produtiva · Aberto suspeita · Fechado
// ======================================================

const firebaseConfig = {
    apiKey: "AIzaSyBBxp4rFHT67f68dh8VKEzaTVHIwAsEHUY",
    authDomain: "projeto-cabista-abc-mogi.firebaseapp.com",
    projectId: "projeto-cabista-abc-mogi",
    storageBucket: "projeto-cabista-abc-mogi.firebasestorage.app",
    messagingSenderId: "1088680332633",
    appId: "1:1088680332633:web:2163f9d686ead7c7c05048",
};

const TELEGRAM_WORKER = "https://cabista-telegram.olhovivoabcmogi.workers.dev/";

// Mesmo controle da Gestão: UIDs autorizados nas regras do Firestore.
const GESTORES_AUTORIZADOS = new Set([
    "UqOz2IJB9FQHZNf2C8DRIWrd1Ms2"
]);

const AREAS = ["Rede Externa", "AST", "Qualidade"];
// Tabela de status do ETA. "grupo" agrupa os subestados de "Com Cabista".
// fim: true -> a barra para de crescer (atividade encerrada para o cabista).
// motivo: texto obrigatório ao escolher o status.
const STATUS = [
    { nome: "Na agenda",       grupo: "Com Cabista", icone: "📅", fundo: "#facc15", borda: "#ca8a04", texto: "#3f2d00" },
    { nome: "Em deslocamento", grupo: "Com Cabista", icone: "🚗", fundo: "#bef264", borda: "#65a30d", texto: "#1a2e05" },
    { nome: "No local",        grupo: "Com Cabista", icone: "📍", fundo: "#22c55e", borda: "#15803d", texto: "#052e16" },
    { nome: "Em testes",       grupo: "Com Cabista", icone: "🔧", fundo: "#0d9488", borda: "#115e59", texto: "#ffffff" },
    { nome: "Não produtiva",   grupo: "Não produtiva", icone: "⛔", fundo: "#ef4444", borda: "#b91c1c", texto: "#ffffff", fim: true,
      motivo: "Motivo da não produtiva (obrigatório):" },
    { nome: "Aberto suspeita", grupo: "Aberto suspeita", icone: "⚠️", fundo: "#fb923c", borda: "#c2410c", texto: "#431407",
      motivo: "Descreva a suspeita (obrigatório):" },
    { nome: "Fechado",         grupo: "Fechado", icone: "✔", fundo: "#3b82f6", borda: "#1d4ed8", texto: "#ffffff", fim: true,
      motivo: "Justificativa de encerramento (obrigatória):" }
];
const STATUS_ETA = STATUS.map(s => s.nome);
const STATUS_POR_NOME = Object.fromEntries(STATUS.map(s => [s.nome, s]));
// Nomes antigos gravados na primeira versão da tela
const STATUS_LEGADO = { "Despachado": "Na agenda", "Em tratativa": "No local", "Suspeita": "Aberto suspeita" };
const HORA_INI = 5;     // primeira hora da grade
const HORA_FIM = 24;    // última hora da grade (exclusiva)
const TURNO_INI = 7;    // fora do turno fica pontilhado
const TURNO_FIM = 19;
const MIN_LARGURA_MIN = 50; // largura mínima de uma atividade, em minutos

if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();
const FV = firebase.firestore.FieldValue;

let papel = null;           // "GESTOR" | "CABISTA"
let meuCabista = null;      // registro do cabista logado
let ocorrencias = [];
let cabistas = [];
let diaAtual = inicioDoDia(new Date());
let termoBusca = "";
let escutas = [];
let relogio = null;
const emAndamento = new Set();

const $ = id => document.getElementById(id);

// ======================================================
// UTILITÁRIOS
// ======================================================

function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function inicioDoDia(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

function paraMs(v) {
    if (!v) return null;
    if (typeof v.toMillis === "function") return v.toMillis();
    if (v instanceof Date) return v.getTime();
    if (typeof v === "number") return v;
    const s = String(v).trim();
    const iso = Date.parse(s);
    if (!isNaN(iso) && /\d{4}-\d{2}-\d{2}/.test(s)) return iso;
    // "dd/mm/aaaa hh:mm(:ss)" ou "dd/mm/aaaa, hh:mm"
    const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[,\s]*(\d{1,2})?:?(\d{2})?:?(\d{2})?/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    return isNaN(iso) ? null : iso;
}

function hora(ms) {
    return ms ? new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "—";
}

function dataHora(ms) {
    return ms ? new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
}

function tempoDesde(ms) {
    if (!ms) return "";
    const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (min < 60) return "há " + min + " min";
    const h = Math.floor(min / 60);
    if (h < 48) return "há " + h + " h" + (min % 60 ? " " + (min % 60) + " min" : "");
    return "há " + Math.floor(h / 24) + " dias";
}

function idOcorrencia(item) {
    const n = String(item.numeroOcorrencia || "").replace(/\D/g, "");
    return n ? "#OCOR-" + n.padStart(4, "0") : "#" + item.docId;
}

function normalizarStatus(status) {
    const t = String(status || "Em aberto").trim().toLowerCase();
    if (t === "em tratativa" || t === "em tratamento") return "Em tratativa";
    if (t === "fechado" || t === "concluído" || t === "concluido") return "Fechado";
    if (t === "improcedente") return "Improcedente";
    return "Em aberto";
}

// Status que a tela mostra. Se a Gestão encerrou direto, a atividade aparece como Fechado.
function statusVisual(item) {
    const principal = normalizarStatus(item.status);
    if (principal === "Fechado" || principal === "Improcedente") return "Fechado";
    const s = STATUS_LEGADO[item.etaStatus] || item.etaStatus;
    return STATUS_ETA.includes(s) ? s : "Na agenda";
}

function classeStatus(s) {
    return "st-" + s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function ehFim(s) { return !!(STATUS_POR_NOME[s] && STATUS_POR_NOME[s].fim); }

// Gera as cores de barras, selos, cartões e botões a partir da tabela STATUS
(function aplicarCoresStatus() {
    const css = STATUS.map(s => {
        const c = classeStatus(s.nome);
        return `.ativ.${c}{background:${s.fundo};border-color:${s.borda};color:${s.texto}}
.selo.${c}{background:${s.fundo};color:${s.texto}}
.card-cab.${c}{border-left-color:${s.fundo}}
.botoes-status button.${c}{background:${s.fundo}22;border-color:${s.borda};color:#0f172a}`;
    }).join("\n");
    const el = document.createElement("style");
    el.textContent = css;
    document.head.append(el);
})();

function ehPendente(item) {
    return !item.etaStatus && normalizarStatus(item.status) === "Em aberto";
}

function aberturaMs(item) {
    return paraMs(item.criadoEm) || paraMs(item.dataHora) || paraMs(item.data_hora);
}

function inicioMs(item) {
    return paraMs(item.etaDespachadoEm) || aberturaMs(item);
}

function fimMs(item) {
    const s = statusVisual(item);
    if (!ehFim(s)) return null;
    if (s === "Fechado") return paraMs(item.etaFimEm) || paraMs(item.etaFechadoEm) || paraMs(item.encerradoEm) || paraMs(item.etaAtualizadoEm);
    return paraMs(item.etaFimEm) || paraMs(item.etaAtualizadoEm);
}

function enderecoCompleto(item) {
    const l1 = [item.logradouro, item.numero].filter(v => String(v ?? "").trim()).join(", ");
    const l2 = [item.cidade, item.uf].filter(v => String(v ?? "").trim()).join("/");
    return [l1, item.bairro, l2, item.cep ? "CEP " + item.cep : ""].filter(Boolean).join(" - ") || "Não informado";
}

function textoBusca(item) {
    return [idOcorrencia(item), item.cluster, item.at, item.tipoFalha, item.tipoAtividade, item.nome,
        item.ponAtividade, item.cabo, item.primaria, item.etaCabistaNome, item.bairro, item.cidade]
        .join(" ").toLowerCase();
}

function passaBusca(item) {
    return !termoBusca || textoBusca(item).includes(termoBusca);
}

function avisar(msg) {
    const el = document.createElement("div");
    el.className = "aviso";
    el.textContent = msg;
    document.body.append(el);
    setTimeout(() => el.remove(), 4000);
}

function quemSou() {
    return (auth.currentUser && (auth.currentUser.email || auth.currentUser.uid)) || "desconhecido";
}

// ======================================================
// LOGIN E PAPÉIS
// ======================================================

document.addEventListener("DOMContentLoaded", () => {
    $("form-login").addEventListener("submit", async ev => {
        ev.preventDefault();
        const botao = $("btn-login");
        $("login-erro").textContent = "";
        botao.disabled = true;
        botao.textContent = "Entrando...";
        try {
            await auth.signInWithEmailAndPassword($("login-email").value.trim(), $("login-senha").value);
            $("login-senha").value = "";
        } catch (e) {
            console.error("Login:", e.code);
            $("login-erro").textContent = "Não foi possível entrar. Confira o e-mail e a senha.";
        } finally {
            botao.disabled = false;
            botao.textContent = "Entrar";
        }
    });

    $("btn-sair").addEventListener("click", () => auth.signOut());
    $("dia-ant").addEventListener("click", () => mudarDia(-1));
    $("dia-prox").addEventListener("click", () => mudarDia(1));
    $("dia-hoje").addEventListener("click", () => { diaAtual = inicioDoDia(new Date()); renderizar(); rolarParaAgora(); });
    $("busca").addEventListener("input", ev => { termoBusca = ev.target.value.trim().toLowerCase(); renderizar(); });
    $("btn-novo-cabista").addEventListener("click", () => abrirCadastroCabista(null));
    $("legenda").innerHTML = STATUS.map(s =>
        `<span><i style="background:${s.fundo}"></i>${esc(s.nome)}</span>`).join("");

    auth.onAuthStateChanged(iniciarSessao);
});

function pararEscutas() {
    escutas.forEach(f => { try { f(); } catch (_) { } });
    escutas = [];
    if (relogio) { clearInterval(relogio); relogio = null; }
}

async function iniciarSessao(usuario) {
    pararEscutas();
    papel = null;
    meuCabista = null;
    ocorrencias = [];
    cabistas = [];
    $("app").hidden = true;
    $("tela-login").hidden = true;

    if (!usuario || usuario.isAnonymous) {
        $("tela-login").hidden = false;
        return;
    }

    try {
        if (GESTORES_AUTORIZADOS.has(usuario.uid)) {
            papel = "GESTOR";
        } else {
            const reg = await db.collection("usuarios").doc(usuario.uid).get();
            const dados = reg.exists ? reg.data() : null;
            if (!dados || dados.ativo !== true || dados.perfil !== "CABISTA") throw new Error("PERFIL_NAO_AUTORIZADO");
            const email = String(usuario.email || "").toLowerCase();
            const snap = await db.collection("cabistas").where("email", "==", email).limit(1).get();
            if (snap.empty || snap.docs[0].data().ativo === false) throw new Error("CABISTA_NAO_CADASTRADO");
            meuCabista = { id: snap.docs[0].id, ...snap.docs[0].data() };
            papel = "CABISTA";
        }
    } catch (e) {
        console.error("Permissão ETA:", e.code || e.message);
        await auth.signOut();
        $("tela-login").hidden = false;
        $("login-erro").textContent = e.message === "CABISTA_NAO_CADASTRADO"
            ? "Seu e-mail não está ligado a nenhum cabista ativo. Fale com a Gestão."
            : "Acesso não autorizado para este perfil. Fale com a Gestão.";
        return;
    }

    $("app").hidden = false;
    $("visao-gestor").hidden = papel !== "GESTOR";
    $("visao-cabista").hidden = papel !== "CABISTA";
    $("link-gestao").hidden = papel !== "GESTOR";
    $("usuario-logado").textContent = (papel === "GESTOR" ? "Gestor" : "Cabista " + meuCabista.nome) + " — " + (usuario.email || "");

    if (papel === "GESTOR") {
        escutas.push(db.collection("cabistas").onSnapshot(s => {
            cabistas = s.docs.map(d => ({ id: d.id, ...d.data() }));
            renderizar();
        }, erroEscuta("cabistas")));
        escutas.push(db.collection("ocorrencias").orderBy("numeroOcorrencia", "desc").onSnapshot(s => {
            ocorrencias = s.docs.map(d => ({ docId: d.id, ...d.data() }));
            renderizar();
        }, erroEscuta("ocorrências")));
        setTimeout(rolarParaAgora, 600);
    } else {
        const email = String(usuario.email || "").toLowerCase();
        escutas.push(db.collection("ocorrencias").where("etaCabistaEmail", "==", email).onSnapshot(s => {
            ocorrencias = s.docs.map(d => ({ docId: d.id, ...d.data() }));
            renderizarCabista();
        }, erroEscuta("suas atividades")));
    }
    relogio = setInterval(() => papel === "GESTOR" ? renderizar() : renderizarCabista(), 60000);
}

function erroEscuta(oque) {
    return erro => {
        console.error("Erro ao carregar " + oque + ":", erro);
        avisar("Não foi possível carregar " + oque + ". Verifique as permissões do Firebase.");
    };
}

// ======================================================
// VISÃO DO GESTOR — GRADE
// ======================================================

function mudarDia(delta) {
    const d = new Date(diaAtual);
    d.setDate(d.getDate() + delta);
    diaAtual = inicioDoDia(d);
    renderizar();
}

function larguraHora() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hora")) || 84;
}

function alturaLinha() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--linha")) || 30;
}

function msParaX(ms) {
    const inicioGrade = diaAtual.getTime() + HORA_INI * 3600e3;
    return (ms - inicioGrade) / 3600e3 * larguraHora();
}

function rolarParaAgora() {
    const wrap = $("grade-wrap");
    if (!wrap) return;
    const alvo = msParaX(Date.now()) - wrap.clientWidth / 2;
    wrap.scrollLeft = Math.max(0, alvo);
}

// Atividades que aparecem no dia: despachadas até o fim do dia e
// ainda abertas, ou encerradas dentro do dia.
function atividadesDoDia() {
    const ini = diaAtual.getTime();
    const fim = ini + 24 * 3600e3;
    const agora = Date.now();
    return ocorrencias.filter(item => {
        if (!item.etaStatus || !item.etaCabistaId) return false;
        const a = inicioMs(item);
        if (!a || a >= fim) return false;
        const b = fimMs(item) || Math.min(agora, fim);
        return b >= ini && passaBusca(item);
    });
}

function renderizar() {
    if (papel !== "GESTOR") return;
    $("data-atual").textContent = diaAtual.toLocaleDateString("pt-BR", {
        weekday: "long", day: "2-digit", month: "long", year: "numeric"
    }).replace(/^./, c => c.toUpperCase());
    renderizarPendentes();
    renderizarGrade();
}

function renderizarPendentes() {
    const lista = ocorrencias.filter(i => ehPendente(i) && passaBusca(i))
        .sort((a, b) => (aberturaMs(a) || 0) - (aberturaMs(b) || 0));
    $("qtd-pend").textContent = lista.length;
    const box = $("lista-pend");
    if (!lista.length) {
        box.innerHTML = '<div class="vazio">Nenhum caso pendente 🎉</div>';
        return;
    }
    box.innerHTML = lista.map(item => `
        <div class="card-pend" draggable="true" data-id="${esc(item.docId)}" title="Clique para ver e despachar">
            <b>${esc(idOcorrencia(item))} · ${esc(item.tipoFalha || item.tipoAtividade || "Ocorrência")}</b>
            <div class="linha2">${esc(item.cluster || "—")} · AT ${esc(item.at || "—")} · PON ${esc(item.ponAtividade || "—")}</div>
            <div class="linha2">Técnico: ${esc(item.nome || "—")}</div>
            <div class="tempo">Aberto ${esc(tempoDesde(aberturaMs(item)))}</div>
        </div>`).join("");
    box.querySelectorAll(".card-pend").forEach(card => {
        card.addEventListener("dragstart", ev => {
            ev.dataTransfer.setData("text/plain", card.dataset.id);
            ev.dataTransfer.effectAllowed = "move";
        });
        card.addEventListener("click", () => abrirDetalhe(card.dataset.id));
    });
}

function linhasDaGrade(ativs) {
    const porId = new Map();
    cabistas.filter(c => c.ativo !== false)
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"))
        .forEach(c => porId.set(c.id, { cab: c, itens: [] }));
    ativs.forEach(item => {
        if (!porId.has(item.etaCabistaId)) {
            const c = cabistas.find(x => x.id === item.etaCabistaId) ||
                { id: item.etaCabistaId, nome: item.etaCabistaNome || "Sem cadastro", ativo: false };
            porId.set(c.id, { cab: c, itens: [] });
        }
        porId.get(item.etaCabistaId).itens.push(item);
    });
    return [...porId.values()];
}

function renderizarGrade() {
    const grade = $("grade");
    const H = larguraHora();
    const L = alturaLinha();
    const horas = HORA_FIM - HORA_INI;
    const larguraPista = horas * H;
    const ehHoje = inicioDoDia(new Date()).getTime() === diaAtual.getTime();
    const agora = Date.now();
    const fimDia = diaAtual.getTime() + 24 * 3600e3;
    const ativs = atividadesDoDia();
    const linhas = linhasDaGrade(ativs);

    let html = '<div class="cab-horas"><div class="canto">Recursos</div>';
    for (let h = HORA_INI; h < HORA_FIM; h++) html += `<div class="h">${h}</div>`;
    html += "</div>";

    if (!linhas.length) {
        html += '<div class="vazio" style="padding:50px">Nenhum cabista cadastrado. Clique em “+ Cadastrar cabista”.</div>';
    }

    for (const { cab, itens } of linhas) {
        // Distribui em faixas para não sobrepor
        const blocos = itens.map(item => {
            const ini = inicioMs(item);
            const fimReal = fimMs(item) || Math.min(agora, fimDia);
            const x1 = Math.max(0, msParaX(ini));
            const x2 = Math.max(x1 + MIN_LARGURA_MIN / 60 * H, msParaX(fimReal));
            return { item, x1, x2: Math.min(x2, larguraPista), ini };
        }).sort((a, b) => a.x1 - b.x1);
        const faixas = [];
        blocos.forEach(b => {
            let f = faixas.findIndex(fim => fim <= b.x1 + 1);
            if (f < 0) { faixas.push(0); f = faixas.length - 1; }
            faixas[f] = b.x2;
            b.faixa = f;
        });
        const alturaLin = Math.max(1, faixas.length) * L + 6;
        const abertos = itens.filter(i => !ehFim(statusVisual(i))).length;

        html += `<div class="linha-rec" data-cab="${esc(cab.id)}" style="height:${alturaLin}px">
            <div class="rec" title="${esc(cab.nome)}${cab.area ? " · " + esc(cab.area) : ""}">
                <span class="ico">👤</span><span class="nome">${esc(cab.nome)}</span>
                <span class="qtd">${abertos ? abertos + " ab." : ""}</span>
                ${cab.ativo === false && !cabistas.some(c => c.id === cab.id) ? "" : `<button class="editar" type="button" data-editar="${esc(cab.id)}" title="Editar cabista">✎</button>`}
            </div>
            <div class="pista" style="width:${larguraPista}px">`;
        // Pontilhado fora do turno
        html += `<div class="fora" style="left:0;width:${(TURNO_INI - HORA_INI) * H}px"></div>`;
        html += `<div class="fora" style="left:${(TURNO_FIM - HORA_INI) * H}px;right:0"></div>`;
        for (let h = 1; h < horas; h++) html += `<div class="div-hora" style="left:${h * H}px"></div>`;
        for (const b of blocos) {
            const s = statusVisual(b.item);
            const icone = STATUS_POR_NOME[s].icone;
            html += `<div class="ativ ${classeStatus(s)}" draggable="true" data-id="${esc(b.item.docId)}"
                style="left:${b.x1}px;width:${Math.max(24, b.x2 - b.x1)}px;top:${3 + b.faixa * L}px"
                title="${esc(idOcorrencia(b.item))} · ${esc(s)} · ${esc(b.item.tipoFalha || "")} · ${esc(b.item.cluster || "")} · desde ${esc(hora(b.ini))}">
                <span>${icone}</span><span class="num">${esc(idOcorrencia(b.item).replace("#OCOR-", ""))}</span>
                <span>${esc(b.item.tipoFalha || b.item.tipoAtividade || "")}</span></div>`;
        }
        html += "</div></div>";
    }

    if (ehHoje) {
        const x = msParaX(agora);
        const esquerda = `calc(var(--col-rec) + ${x}px)`;
        html += `<div class="agora" style="left:${esquerda}"></div>`;
        html += `<div class="agora-tag" style="left:${esquerda};top:8px">${esc(hora(agora))}</div>`;
    }

    grade.innerHTML = html;
    grade.style.width = `calc(var(--col-rec) + ${larguraPista}px)`;

    grade.querySelectorAll(".ativ").forEach(el => {
        el.addEventListener("click", () => abrirDetalhe(el.dataset.id));
        el.addEventListener("dragstart", ev => {
            ev.dataTransfer.setData("text/plain", el.dataset.id);
            ev.dataTransfer.effectAllowed = "move";
        });
    });
    grade.querySelectorAll("[data-editar]").forEach(b =>
        b.addEventListener("click", ev => { ev.stopPropagation(); abrirCadastroCabista(b.dataset.editar); }));
    grade.querySelectorAll(".linha-rec").forEach(linha => {
        linha.addEventListener("dragover", ev => { ev.preventDefault(); linha.classList.add("alvo"); });
        linha.addEventListener("dragleave", () => linha.classList.remove("alvo"));
        linha.addEventListener("drop", async ev => {
            ev.preventDefault();
            linha.classList.remove("alvo");
            const id = ev.dataTransfer.getData("text/plain");
            const item = ocorrencias.find(o => o.docId === id);
            const cab = cabistas.find(c => c.id === linha.dataset.cab);
            if (!item || !cab) return;
            if (item.etaCabistaId === cab.id) return;
            if (item.etaCabistaId && !confirm(`Transferir ${idOcorrencia(item)} de ${item.etaCabistaNome} para ${cab.nome}?`)) return;
            await despachar(item, cab);
        });
    });
}

// ======================================================
// VISÃO DO CABISTA (celular)
// ======================================================

function renderizarCabista() {
    if (papel !== "CABISTA") return;
    $("titulo-caixa").textContent = "Caixa de " + meuCabista.nome;
    const hojeIni = inicioDoDia(new Date()).getTime();
    const lista = ocorrencias
        .filter(i => i.etaStatus && (!ehFim(statusVisual(i)) || (fimMs(i) || 0) >= hojeIni))
        .sort((a, b) => {
            const ordem = s => ehFim(s) ? 1 : 0;
            return ordem(statusVisual(a)) - ordem(statusVisual(b)) || (inicioMs(a) || 0) - (inicioMs(b) || 0);
        });
    const box = $("lista-cabista");
    if (!lista.length) {
        box.innerHTML = '<div class="vazio">Nenhuma atividade na sua caixa no momento.</div>';
        return;
    }
    box.innerHTML = lista.map(item => {
        const s = statusVisual(item);
        return `<div class="card-cab ${classeStatus(s)} ${ehFim(s) ? "encerrado" : ""}">
            <div class="t"><span>${esc(idOcorrencia(item))}</span><span class="selo ${classeStatus(s)}">${esc(s)}</span></div>
            <div class="info">
                <div><b>${esc(item.tipoFalha || item.tipoAtividade || "Ocorrência")}</b></div>
                <div>${esc(item.cluster || "—")} · AT ${esc(item.at || "—")} · PON ${esc(item.ponAtividade || "—")}</div>
                <div>Cabo ${esc(item.cabo || "—")} · Primária ${esc(item.primaria || "—")}</div>
                <div>${esc(enderecoCompleto(item))}</div>
                <div>Recebido ${esc(dataHora(inicioMs(item)))}</div>
            </div>
            ${ehFim(s) ? "" : botoesStatus(s, item.docId, ["Na agenda"])}
        </div>`;
    }).join("");
    box.querySelectorAll("[data-st]").forEach(b => b.addEventListener("click", async () => {
        const item = ocorrencias.find(o => o.docId === b.dataset.id);
        if (item) await pedirEMudarStatus(item, b.dataset.st);
    }));
}

// Botões de status agrupados: Com Cabista (4 subestados) + demais.
function botoesStatus(atual, docId, ocultar = [], comEmAberto = false) {
    const botao = st => {
        const cfg = STATUS_POR_NOME[st];
        return `<button type="button" class="${classeStatus(st)} ${st === atual ? "atual" : ""}" data-st="${esc(st)}" data-id="${esc(docId)}">${cfg.icone} ${esc(st)}</button>`;
    };
    const sub = STATUS.filter(s => s.grupo === "Com Cabista" && !ocultar.includes(s.nome)).map(s => botao(s.nome)).join("");
    const outros = STATUS.filter(s => s.grupo !== "Com Cabista" && !ocultar.includes(s.nome)).map(s => botao(s.nome)).join("");
    return `<div class="grupo-status"><span>Com Cabista</span><div class="botoes-status">${sub}</div></div>
        <div class="grupo-status"><div class="botoes-status">${outros}
        ${comEmAberto ? `<button type="button" class="b-aberto cheio" data-st="Em aberto" data-id="${esc(docId)}">↩ Em aberto (voltar para pendentes)</button>` : ""}
        </div></div>`;
}

// ======================================================
// MODAIS
// ======================================================

function fecharModal() { $("modal-raiz").innerHTML = ""; }

function abrirModal(titulo, corpo, rodape) {
    $("modal-raiz").innerHTML = `<div class="fundo-modal"><div class="modal" role="dialog" aria-modal="true">
        <header><h2>${titulo}</h2><button type="button" data-fechar aria-label="Fechar">×</button></header>
        <div class="corpo">${corpo}</div>
        ${rodape ? `<div class="rodape-modal">${rodape}</div>` : ""}
    </div></div>`;
    const raiz = $("modal-raiz");
    raiz.querySelector("[data-fechar]").addEventListener("click", fecharModal);
    raiz.querySelector(".fundo-modal").addEventListener("click", ev => { if (ev.target.classList.contains("fundo-modal")) fecharModal(); });
    return raiz;
}

function abrirDetalhe(docId) {
    const item = ocorrencias.find(o => o.docId === docId);
    if (!item) return;
    const pendente = ehPendente(item);
    const s = pendente ? "Pendente" : statusVisual(item);
    const ativos = cabistas.filter(c => c.ativo !== false)
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    const historico = Array.isArray(item.etaHistorico) ? item.etaHistorico.slice(-8).reverse() : [];

    const corpo = `
        <dl>
            <dt>Status ETA</dt><dd>${esc(s)}</dd>
            <dt>Status Gestão</dt><dd>${esc(normalizarStatus(item.status))}</dd>
            <dt>Cabista</dt><dd>${esc(item.etaCabistaNome || "—")}</dd>
            <dt>Aberto em</dt><dd>${esc(dataHora(aberturaMs(item)))}</dd>
            <dt>Despachado</dt><dd>${esc(dataHora(paraMs(item.etaDespachadoEm)))}</dd>
            <dt>Técnico</dt><dd>${esc(item.nome || "—")} ${item.contato ? "· " + esc(item.contato) : ""}</dd>
            <dt>Cluster / AT</dt><dd>${esc(item.cluster || "—")} / ${esc(item.at || "—")}</dd>
            <dt>Atividade</dt><dd>${esc(item.tipoAtividade || "—")}</dd>
            <dt>Tipo de falha</dt><dd>${esc(item.tipoFalha || "—")}</dd>
            <dt>PON / Cabo</dt><dd>${esc(item.ponAtividade || "—")} / ${esc(item.cabo || "—")}</dd>
            <dt>Primária</dt><dd>${esc(item.primaria || "—")}</dd>
            <dt>Endereço</dt><dd>${esc(enderecoCompleto(item))}</dd>
            ${item.lat && item.lng ? `<dt>GPS</dt><dd><a href="https://www.google.com/maps?q=${encodeURIComponent(item.lat + "," + item.lng)}" target="_blank" rel="noopener">Abrir no mapa</a></dd>` : ""}
            <dt>Observações</dt><dd>${esc(item.observacoes || "Nenhuma")}</dd>
            ${item.etaMotivo ? `<dt>Motivo (${esc(s)})</dt><dd>${esc(item.etaMotivo)}</dd>` : item.etaSuspeitaObs ? `<dt>Suspeita</dt><dd>${esc(item.etaSuspeitaObs)}</dd>` : ""}
        </dl>
        <label for="sel-cabista">${pendente ? "Despachar para" : "Transferir para"}</label>
        <div style="display:flex;gap:8px">
            <select id="sel-cabista"><option value="">Selecione o cabista…</option>
                ${ativos.map(c => `<option value="${esc(c.id)}" ${c.id === item.etaCabistaId ? "selected" : ""}>${esc(c.nome)}</option>`).join("")}
            </select>
            <button type="button" class="btn-acao" id="btn-despachar">${pendente ? "Despachar" : "Transferir"}</button>
        </div>
        ${pendente ? "" : `
        <label>Alterar status</label>
        ${botoesStatus(s, item.docId, [], true)}`}
        ${historico.length ? `<ul class="historico">${historico.map(h =>
            `<li>${esc(dataHora(paraMs(h.em)))} — ${esc(h.status)}${h.cabista ? " (" + esc(h.cabista) + ")" : ""} · ${esc(h.por || "")}${h.obs ? " · " + esc(h.obs) : ""}</li>`).join("")}</ul>` : ""}
    `;
    const rodape = pendente ? "" : `<button type="button" class="btn-perigo" id="btn-devolver">Devolver para pendentes</button>`;
    const raiz = abrirModal(esc(idOcorrencia(item)), corpo, rodape);

    raiz.querySelector("#btn-despachar").addEventListener("click", async () => {
        const cab = cabistas.find(c => c.id === raiz.querySelector("#sel-cabista").value);
        if (!cab) return avisar("Selecione um cabista.");
        if (cab.id === item.etaCabistaId) return avisar("O caso já está com " + cab.nome + ".");
        if (await despachar(item, cab)) fecharModal();
    });
    raiz.querySelectorAll("[data-st]").forEach(b => b.addEventListener("click", async () => {
        if (b.dataset.st === s) return;
        if (b.dataset.st === "Em aberto") {
            if (!confirm(`Voltar ${idOcorrencia(item)} para Em aberto (casos pendentes)?`)) return;
            if (await devolver(item)) fecharModal();
            return;
        }
        if (await pedirEMudarStatus(item, b.dataset.st)) fecharModal();
    }));
    const dev = raiz.querySelector("#btn-devolver");
    if (dev) dev.addEventListener("click", async () => {
        if (!confirm(`Devolver ${idOcorrencia(item)} para os casos pendentes?`)) return;
        if (await devolver(item)) fecharModal();
    });
}

function abrirCadastroCabista(id) {
    const cab = id ? cabistas.find(c => c.id === id) : null;
    const corpo = `
        <label for="cab-nome">Nome do cabista *</label>
        <input id="cab-nome" maxlength="80" value="${esc(cab ? cab.nome : "")}" placeholder="Ex.: João da Silva">
        <label for="cab-area">Área de atuação</label>
        <select id="cab-area">${AREAS.map(a => `<option ${cab && cab.area === a ? "selected" : ""}>${a}</option>`).join("")}</select>
        <label for="cab-email">E-mail de login do cabista (opcional)</label>
        <input id="cab-email" type="email" value="${esc(cab ? cab.email || "" : "")}" placeholder="Para ele mesmo mudar o status pelo celular">
        ${cab ? `<label style="display:flex;gap:8px;align-items:center;font-weight:600"><input id="cab-ativo" type="checkbox" style="width:auto" ${cab.ativo !== false ? "checked" : ""}> Ativo (aparece na grade)</label>` : ""}
    `;
    const raiz = abrirModal(cab ? "Editar cabista" : "Cadastrar cabista", corpo,
        `<button type="button" class="btn-sec" data-fechar2>Cancelar</button><button type="button" class="btn-acao" id="btn-salvar-cab">Salvar</button>`);
    raiz.querySelector("[data-fechar2]").addEventListener("click", fecharModal);
    raiz.querySelector("#btn-salvar-cab").addEventListener("click", async () => {
        const nome = raiz.querySelector("#cab-nome").value.trim().replace(/\s+/g, " ");
        const email = raiz.querySelector("#cab-email").value.trim().toLowerCase();
        const area = raiz.querySelector("#cab-area").value;
        const ativoEl = raiz.querySelector("#cab-ativo");
        if (nome.length < 3) return avisar("Informe o nome do cabista.");
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return avisar("E-mail inválido.");
        if (cabistas.some(c => c.id !== id && String(c.nome).toLowerCase() === nome.toLowerCase()))
            return avisar("Já existe um cabista com esse nome.");
        if (email && cabistas.some(c => c.id !== id && c.email === email))
            return avisar("Esse e-mail já está ligado a outro cabista.");
        const dados = {
            nome, email, area,
            ativo: ativoEl ? ativoEl.checked : true,
            atualizadoEm: FV.serverTimestamp(),
            atualizadoPor: quemSou()
        };
        try {
            if (cab) {
                await db.collection("cabistas").doc(id).update(dados);
            } else {
                await db.collection("cabistas").add({ ...dados, criadoEm: FV.serverTimestamp() });
            }
            fecharModal();
            avisar("Cabista " + nome + " salvo.");
        } catch (e) {
            console.error("Salvar cabista:", e);
            avisar("Não foi possível salvar o cabista (" + (e.code || e.message) + ").");
        }
    });
}

// ======================================================
// GRAVAÇÕES NO FIRESTORE
// ======================================================

function registroHistorico(status, extra = {}) {
    return FV.arrayUnion({ status, em: new Date().toISOString(), por: quemSou(), ...extra });
}

async function executar(item, fn) {
    if (emAndamento.has(item.docId)) return false;
    emAndamento.add(item.docId);
    try {
        await fn();
        return true;
    } catch (e) {
        console.error("ETA:", e);
        avisar(e.code === "permission-denied"
            ? "Sem permissão para alterar esta ocorrência. Verifique as regras do Firebase."
            : "Erro ao salvar: " + (e.message || e.code));
        return false;
    } finally {
        emAndamento.delete(item.docId);
    }
}

async function despachar(item, cab) {
    if (papel !== "GESTOR") return false;
    const encerrado = ["Fechado", "Improcedente"].includes(normalizarStatus(item.status));
    if (encerrado && !confirm(`${idOcorrencia(item)} está encerrada na Gestão. Reabrir e despachar para ${cab.nome}?`)) return false;
    const agoraIso = new Date().toISOString();
    const area = cab.area || item.areaAtuacao || "Rede Externa";
    const alt = {
        etaCabistaId: cab.id,
        etaCabistaNome: cab.nome,
        etaCabistaEmail: cab.email || "",
        etaStatus: "Na agenda",
        etaDespachadoEm: agoraIso,
        etaFimEm: FV.delete(),
        etaMotivo: FV.delete(),
        etaAtualizadoEm: agoraIso,
        etaAtualizadoPor: quemSou(),
        etaFechadoEm: FV.delete(),
        etaGrupo: "Com Cabista",
        etaHistorico: registroHistorico(item.etaCabistaId ? "Transferido (Na agenda)" : "Na agenda", { cabista: cab.nome }),
        // Espelho na Gestão
        status: "Em tratativa",
        responsavelTratativa: cab.nome,
        areaAtuacao: area
    };
    if (item.areaAtuacao !== area || !item.direcionadoEm) alt.direcionadoEm = FV.serverTimestamp();
    if (encerrado) alt.reabertoEm = FV.serverTimestamp();
    const ok = await executar(item, () => db.collection("ocorrencias").doc(item.docId).update(alt));
    if (ok) avisar(idOcorrencia(item) + " despachada para " + cab.nome + ".");
    return ok;
}

async function pedirEMudarStatus(item, novo) {
    const cfg = STATUS_POR_NOME[novo];
    if (!cfg) return false;
    let obs = null;
    if (cfg.motivo) {
        obs = prompt(cfg.motivo, statusVisual(item) === novo ? (item.etaMotivo || "") : "");
        if (obs === null) return false;
        obs = obs.trim();
        if (obs.length < 3) { avisar("Preencha o motivo."); return false; }
    }
    return mudarStatus(item, novo, obs);
}

async function mudarStatus(item, novo, obs) {
    const cfg = STATUS_POR_NOME[novo];
    if (!cfg) return false;
    if (papel === "CABISTA" && novo === "Na agenda") return false;
    const agoraIso = new Date().toISOString();
    const eraFechado = ["Fechado", "Improcedente"].includes(normalizarStatus(item.status));
    const alt = {
        etaStatus: novo,
        etaGrupo: cfg.grupo,
        etaAtualizadoEm: agoraIso,
        etaAtualizadoPor: quemSou(),
        etaMotivo: obs ? obs : FV.delete(),
        etaFimEm: cfg.fim ? agoraIso : FV.delete(),
        etaHistorico: registroHistorico(novo, obs ? { obs } : {})
    };

    if (novo === "Fechado") {
        // Espelho na Gestão: fecha a ocorrência de verdade
        alt.status = "Fechado";
        alt.justificativaEncerramento = obs;
        alt.encerradoEm = FV.serverTimestamp();
        alt.encerradoPor = auth.currentUser.uid;
    } else {
        // Com Cabista, Não produtiva e Aberto suspeita seguem "Em tratativa" na Gestão
        alt.status = "Em tratativa";
        if (eraFechado) alt.reabertoEm = FV.serverTimestamp();
    }

    const ok = await executar(item, () => db.collection("ocorrencias").doc(item.docId).update(alt));
    if (!ok) return false;
    avisar(idOcorrencia(item) + " → " + (cfg.grupo === "Com Cabista" ? "Com Cabista · " : "") + novo);
    if (novo === "Fechado" && !eraFechado) notificarTelegram(item);
    return true;
}

async function devolver(item) {
    if (papel !== "GESTOR") return false;
    const alt = {
        etaStatus: FV.delete(),
        etaCabistaId: FV.delete(),
        etaCabistaNome: FV.delete(),
        etaCabistaEmail: FV.delete(),
        etaDespachadoEm: FV.delete(),
        etaGrupo: FV.delete(),
        etaMotivo: FV.delete(),
        etaFimEm: FV.delete(),
        etaTratativaEm: FV.delete(),
        etaSuspeitaEm: FV.delete(),
        etaSuspeitaObs: FV.delete(),
        etaFechadoEm: FV.delete(),
        etaAtualizadoEm: new Date().toISOString(),
        etaAtualizadoPor: quemSou(),
        etaHistorico: registroHistorico("Em aberto (devolvido)", { cabista: item.etaCabistaNome || "" }),
        status: "Em aberto",
        responsavelTratativa: FV.delete()
    };
    if (["Fechado", "Improcedente"].includes(normalizarStatus(item.status))) alt.reabertoEm = FV.serverTimestamp();
    const ok = await executar(item, () => db.collection("ocorrencias").doc(item.docId).update(alt));
    if (ok) avisar(idOcorrencia(item) + " voltou para os pendentes.");
    return ok;
}

// Mesmo aviso da Gestão quando uma ocorrência é fechada.
async function notificarTelegram(item) {
    try {
        const token = await auth.currentUser.getIdToken();
        const r = await fetch(TELEGRAM_WORKER, {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
            body: JSON.stringify({ ocorrenciaId: item.docId })
        });
        if (!r.ok) throw new Error("HTTP " + r.status);
    } catch (e) {
        console.error("Telegram:", e);
        avisar("Fechada no sistema, mas o aviso no Telegram não foi confirmado.");
    }
}
