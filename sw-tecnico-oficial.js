/*
 * PROJETO CABISTA - SERVICE WORKER OFICIAL
 *
 * Versão: 3 (tema visual novo em cache offline)
 *
 * Objetivos:
 * - Atualizar os arquivos do Portal do Técnico.
 * - Disponibilizar a versão atualizada offline.
 * - Preservar o IndexedDB e as ocorrências pendentes.
 * - Não interceptar envios de ocorrências.
 * - Não armazenar respostas das APIs Firebase/Worker.
 */

const CACHE = "olho-vivo-pwa-oficial-v3";

const CACHES_ANTIGOS = ["olho-vivo-pwa-oficial-v1", "olho-vivo-pwa-oficial-v2"];

const LOCAL = [
    "./tecnico.html",
    "./tecnico.js",
    "./tema.css",
    "./fontes/public-sans.woff2"
];

const EXTERNOS = [
    "https://www.gstatic.com/firebasejs/9.22.2/firebase-app-compat.js",
    "https://www.gstatic.com/firebasejs/9.22.2/firebase-auth-compat.js",
    "https://www.gstatic.com/firebasejs/9.22.2/firebase-firestore-compat.js",
    "https://cdn.jsdelivr.net/npm/@emailjs/browser@3/dist/email.min.js"
];

const URLS = [
    ...LOCAL.map(
        caminho => new URL(caminho, self.registration.scope).href
    ),
    ...EXTERNOS
];

const URLS_LOCAIS = LOCAL.map(
    caminho => new URL(caminho, self.registration.scope).href
);

// ==========================================
// INSTALAÇÃO
// ==========================================

self.addEventListener("install", event => {

    event.waitUntil((async () => {

        const cache = await caches.open(CACHE);

        // Baixa os arquivos atuais ignorando versões antigas
        // eventualmente armazenadas no cache HTTP.
        await Promise.all(URLS.map(async url => {

            const mesmaOrigem =
                new URL(url).origin === self.location.origin;

            const request = new Request(url, {
                mode: mesmaOrigem ? "same-origin" : "no-cors",
                cache: mesmaOrigem ? "reload" : "default"
            });

            const response = await fetch(request);

            if (
                !response ||
                (
                    response.type !== "opaque" &&
                    !response.ok
                )
            ) {
                throw new Error(
                    "Recurso essencial indisponível: " + url
                );
            }

            await cache.put(request, response);

        }));

        console.log(
            "Projeto Cabista: versão 2 armazenada para uso offline."
        );

        await self.skipWaiting();

    })());

});

// ==========================================
// ATIVAÇÃO
// ==========================================

self.addEventListener("activate", event => {

    event.waitUntil((async () => {

        // Remove somente o cache antigo deste
        // Service Worker. Não altera o IndexedDB,
        // localStorage ou outros caches do projeto.
        await Promise.all(CACHES_ANTIGOS.map(nome => caches.delete(nome)));

        await self.clients.claim();

        console.log(
            "Projeto Cabista: Service Worker versão 3 ativado."
        );

    })());

});

// ==========================================
// INTERCEPTAÇÃO DE REQUISIÇÕES
// ==========================================

self.addEventListener("fetch", event => {

    const req = event.request;

    // Nunca interceptar POST ou outros métodos.
    // Os envios de ocorrências continuam diretos.
    if (req.method !== "GET") {
        return;
    }

    const url = new URL(req.url);

    // Não interceptar APIs, Firebase ou Workers.
    if (!URLS.includes(url.href)) {
        return;
    }

    // ==========================================
    // ARQUIVOS LOCAIS: REDE PRIMEIRO
    // ==========================================

    if (URLS_LOCAIS.includes(url.href)) {

        event.respondWith((async () => {

            const cache = await caches.open(CACHE);

            try {

                // Com internet, consulta a versão atual.
                const response = await fetch(
                    new Request(req, {
                        cache: "no-store"
                    })
                );

                if (!response.ok) {
                    throw new Error(
                        "Arquivo indisponível: " + response.status
                    );
                }

                // Atualiza o cache offline.
                await cache.put(
                    req,
                    response.clone()
                );

                return response;

            } catch (erro) {

                // Sem internet, utiliza a última versão
                // que foi armazenada com sucesso.
                const salvo = await cache.match(req);

                if (salvo) {
                    return salvo;
                }

                return new Response(
                    "Portal do Técnico indisponível offline. " +
                    "Abra o portal uma vez com internet " +
                    "para armazenar os arquivos.",
                    {
                        status: 503,
                        headers: {
                            "Content-Type":
                                "text/plain; charset=utf-8"
                        }
                    }
                );
            }

        })());

        return;
    }

    // ==========================================
    // BIBLIOTECAS EXTERNAS: CACHE PRIMEIRO
    // ==========================================

    event.respondWith((async () => {

        const cache = await caches.open(CACHE);

        const salvo = await cache.match(req);

        if (salvo) {
            return salvo;
        }

        const response = await fetch(req);

        if (
            response &&
            (
                response.ok ||
                response.type === "opaque"
            )
        ) {
            await cache.put(
                req,
                response.clone()
            );
        }

        return response;

    })());

});