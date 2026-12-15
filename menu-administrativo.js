
"use strict";

// PROJETO CABISTA — MENU ADMINISTRATIVO
// Complemento não destrutivo do Portal de Gestão.

(function () {
    function instalarMenu() {
        const portal = document.getElementById("portal-gestao");

        if (!portal || document.getElementById("menu-administrativo")) {
            return;
        }

        const menu = document.createElement("nav");
        menu.id = "menu-administrativo";
        menu.setAttribute("aria-label", "Administração do Projeto Cabista");

        menu.innerHTML = `
            <div style="
                margin: 20px 0;
                padding: 18px;
                border: 1px solid #e2e8f0;
                border-radius: 12px;
                background: #f8fafc;
            ">
                <h3 style="
                    margin: 0 0 12px;
                    color: #660099;
                    font-size: 17px;
                ">Administração do Sistema</h3>

                <div style="
                    display: flex;
                    flex-wrap: wrap;
                    gap: 10px;
                ">
                    <a href="usuarios.html" style="
                        background: #660099;
                        color: white;
                        padding: 12px 16px;
                        border-radius: 8px;
                        text-decoration: none;
                        font-weight: bold;
                    ">👥 Administração de Usuários</a>

                    <a href="clusters.html" style="
                        background: #660099;
                        color: white;
                        padding: 12px 16px;
                        border-radius: 8px;
                        text-decoration: none;
                        font-weight: bold;
                    ">🗂️ Clusters e ATs</a>
                </div>
            </div>
        `;

        const titulo = portal.querySelector("h2");

        if (titulo) {
            titulo.insertAdjacentElement("afterend", menu);
        } else {
            portal.prepend(menu);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", instalarMenu);
    } else {
        instalarMenu();
    }
})();
