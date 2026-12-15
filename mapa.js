"use strict";

// ======================================================
// PROJETO CABISTA — MAPA DOS APONTAMENTOS
// Zonas de calor + contadores por zona, a partir do GPS
// enviado pelos técnicos. Leitura conforme as regras do
// Firestore (Gestão vê tudo; perfis de área veem a sua área).
// ======================================================

const firebaseConfig = {
    apiKey: "AIzaSyBBxp4rFHT67f68dh8VKEzaTVHIwAsEHUY",
    authDomain: "projeto-cabista-abc-mogi.firebaseapp.com",
    projectId: "projeto-cabista-abc-mogi",
    storageBucket: "projeto-cabista-abc-mogi.firebasestorage.app",
    messagingSenderId: "1088680332633",
    appId: "1:1088680332633:web:2163f9d686ead7c7c05048"
};

if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}

const db = firebase.firestore();
const auth = firebase.auth();

const GESTORES_AUTORIZADOS = new Set([
    "UqOz2IJB9FQHZNf2C8DRIWrd1Ms2"
]);
const AREA_POR_PERFIL = { AST: "AST", REDE_EXTERNA: "Rede Externa", QUALIDADE: "Qualidade" };

// Centro inicial: região do ABC / Mogi das Cruzes.
const CENTRO_INICIAL = [-23.62, -46.42];

let mapa = null;
let camadaCalor = null;
let camadaGrupos = null;
let todos = [];
let cancelarEscuta = null;
let jaEnquadrou = false;

const el = (id) => document.getElementById(id);

function escaparHTML(texto) {
    return String(texto ?? "").replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function normalizarStatus(status) {
    const t = String(status || "Em aberto").trim().toLowerCase();
    if (t === "em tratativa" || t === "em tratamento") return "Em tratativa";
    if (t === "fechado" || t === "concluído" || t === "concluido") return "Fechado";
    if (t === "improcedente") return "Improcedente";
    return "Em aberto";
}

function idOcorrencia(item) {
    const n = String(item.numeroOcorrencia || "").replace(/\D/g, "");
    return n ? "#OCOR-" + n.padStart(4, "0") : "#OCOR-????";
}

// dataHora vem como "25/11/2026, 10:30:00" (pt-BR, horário de Brasília).
function lerData(dataHora) {
    const m = String(dataHora || "").match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) return null;
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
}

function coordenadas(item) {
    const lat = Number(item.lat);
    const lng = Number(item.lng);
    if (item.lat == null || item.lng == null || item.lat === "" || item.lng === "") return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
    return [lat, lng];
}

// ------------------------------------------------------
// LOGIN
// ------------------------------------------------------

el("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const botao = el("btn-login");
    el("erro-login").textContent = "";
    botao.disabled = true;
    botao.textContent = "Entrando...";
    try {
        await auth.signInWithEmailAndPassword(el("login-email").value.trim(), el("login-senha").value);
        el("login-senha").value = "";
    } catch (erro) {
        console.error("Erro no login:", erro.code);
        el("erro-login").textContent = "Não foi possível entrar. Confira o e-mail e a senha.";
    } finally {
        botao.disabled = false;
        botao.textContent = "Entrar";
    }
});

el("btn-sair").addEventListener("click", () => auth.signOut());

auth.onAuthStateChanged(async (usuario) => {
    if (cancelarEscuta) { cancelarEscuta(); cancelarEscuta = null; }
    el("portal").hidden = true;
    el("btn-sair").hidden = true;
    el("tela-login").hidden = true;

    if (!usuario || usuario.isAnonymous) {
        el("tela-login").hidden = false;
        return;
    }

    let consulta;
    try {
        if (GESTORES_AUTORIZADOS.has(usuario.uid)) {
            consulta = db.collection("ocorrencias");
        } else {
            const registro = await db.collection("usuarios").doc(usuario.uid).get();
            const dados = registro.exists ? registro.data() : null;
            if (!dados || dados.ativo !== true || !Object.hasOwn(AREA_POR_PERFIL, dados.perfil)) {
                throw new Error("PERFIL_NAO_AUTORIZADO");
            }
            consulta = db.collection("ocorrencias").where("areaAtuacao", "==", AREA_POR_PERFIL[dados.perfil]);
        }
    } catch (erro) {
        console.error("Permissão do mapa:", erro.code || erro.message);
        await auth.signOut();
        el("tela-login").hidden = false;
        el("erro-login").textContent = "Acesso não autorizado para este perfil. Contate a Gestão.";
        return;
    }

    el("portal").hidden = false;
    el("btn-sair").hidden = false;
    iniciarMapa();

    cancelarEscuta = consulta.onSnapshot((snapshot) => {
        todos = snapshot.docs.map((doc) => {
            const d = doc.data();
            // Mantém só o necessário para o mapa (a foto não é usada aqui).
            return {
                numeroOcorrencia: d.numeroOcorrencia,
                lat: d.lat, lng: d.lng,
                status: normalizarStatus(d.status),
                tipoAtividade: d.tipoAtividade || "",
                tipoFalha: d.tipoFalha || "",
                cluster: d.cluster || "",
                at: d.at || "",
                nome: d.nome || "",
                cabo: d.cabo || "",
                primaria: d.primaria || "",
                ponAtividade: d.ponAtividade || "",
                dataHora: d.dataHora || "",
                endereco: [d.logradouro, d.numero, d.bairro, d.cidade].filter(Boolean).join(", ")
            };
        });
        atualizarOpcoesCluster();
        desenhar();
        el("atualizado").textContent = " Atualizado às " +
            new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) + ".";
    }, (erro) => {
        console.error("Erro ao ler apontamentos:", erro.code || erro.message);
        alert("Não foi possível carregar os apontamentos. Verifique sua permissão.");
    });
});

// ------------------------------------------------------
// MAPA
// ------------------------------------------------------

function iniciarMapa() {
    if (mapa) {
        setTimeout(() => mapa.invalidateSize(), 50);
        return;
    }
    mapa = L.map("mapa").setView(CENTRO_INICIAL, 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; colaboradores do OpenStreetMap"
    }).addTo(mapa);

    camadaCalor = L.heatLayer([], {
        radius: 28, blur: 22, maxZoom: 16, minOpacity: 0.35,
        gradient: { 0.2: "#3b82f6", 0.4: "#22c55e", 0.6: "#eab308", 0.8: "#f97316", 1.0: "#dc2626" }
    }).addTo(mapa);

    camadaGrupos = L.markerClusterGroup({
        showCoverageOnHover: true,
        maxClusterRadius: 60,
        spiderfyOnMaxZoom: true
    }).addTo(mapa);

    ["f-periodo", "f-atividade", "f-status", "f-cluster"].forEach((id) =>
        el(id).addEventListener("change", desenhar));

    el("camada-calor").addEventListener("change", (e) => {
        if (e.target.checked) camadaCalor.addTo(mapa); else mapa.removeLayer(camadaCalor);
    });
    el("camada-contador").addEventListener("change", (e) => {
        if (e.target.checked) camadaGrupos.addTo(mapa); else mapa.removeLayer(camadaGrupos);
    });
}

function atualizarOpcoesCluster() {
    const select = el("f-cluster");
    const atual = select.value;
    const clusters = [...new Set(todos.map((i) => i.cluster).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    select.innerHTML = '<option value="">Todos os clusters</option>' +
        clusters.map((c) => `<option value="${escaparHTML(c)}">${escaparHTML(c)}</option>`).join("");
    if (clusters.includes(atual)) select.value = atual;
}

function filtrar() {
    const periodo = el("f-periodo").value;
    const atividade = el("f-atividade").value;
    const status = el("f-status").value;
    const cluster = el("f-cluster").value;

    let limite = null;
    if (periodo !== "todos") {
        const hoje = new Date();
        limite = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
        limite.setDate(limite.getDate() - (Number(periodo) - 1));
    }

    return todos.filter((i) => {
        if (atividade && i.tipoAtividade !== atividade) return false;
        if (status && i.status !== status) return false;
        if (cluster && i.cluster !== cluster) return false;
        if (limite) {
            const d = lerData(i.dataHora);
            if (!d || d < limite) return false;
        }
        return true;
    });
}

function popup(i) {
    const [lat, lng] = coordenadas(i);
    return `<div class="popup">
        <p><strong>${escaparHTML(idOcorrencia(i))}</strong> — ${escaparHTML(i.status)}</p>
        <p><b>Atividade:</b> ${escaparHTML(i.tipoAtividade || "-")} · <b>Falha:</b> ${escaparHTML(i.tipoFalha || "-")}</p>
        <p><b>Cluster/AT:</b> ${escaparHTML(i.cluster || "-")} / ${escaparHTML(i.at || "-")}</p>
        <p><b>PON:</b> ${escaparHTML(i.ponAtividade || "-")} · <b>Cabo:</b> ${escaparHTML(i.cabo || "-")} · <b>Primária:</b> ${escaparHTML(i.primaria || "-")}</p>
        <p><b>Técnico:</b> ${escaparHTML(i.nome || "-")}</p>
        <p><b>Data:</b> ${escaparHTML(i.dataHora || "-")}</p>
        ${i.endereco ? `<p><b>Endereço:</b> ${escaparHTML(i.endereco)}</p>` : ""}
        <p><a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener">Abrir no Google Maps</a></p>
    </div>`;
}

function desenhar() {
    if (!mapa) return;
    const itens = filtrar();
    const comGps = itens.filter((i) => coordenadas(i));

    el("c-total").textContent = itens.length;
    el("c-gps").textContent = comGps.length;
    el("c-semgps").textContent = itens.length - comGps.length;
    el("c-aberto").textContent = itens.filter((i) => i.status === "Em aberto").length;
    el("c-reparo").textContent = itens.filter((i) => i.tipoAtividade === "Reparo").length;
    el("c-altas").textContent = itens.filter((i) => i.tipoAtividade === "Altas").length;

    camadaCalor.setLatLngs(comGps.map((i) => [...coordenadas(i), 1]));

    camadaGrupos.clearLayers();
    comGps.forEach((i) => {
        L.marker(coordenadas(i)).bindPopup(popup(i)).addTo(camadaGrupos);
    });

    if (!jaEnquadrou && comGps.length) {
        const limites = L.latLngBounds(comGps.map(coordenadas));
        mapa.fitBounds(limites.pad(0.15), { maxZoom: 15 });
        jaEnquadrou = true;
    }
}
