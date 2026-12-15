/* Estilos Adicionais do Formulário do Técnico */
.form-card {
    background: #ffffff;
    border-radius: 16px;
    padding: 30px 35px;
    width: 100%;
    max-width: 650px;
    box-shadow: 0 10px 25px rgba(0, 0, 0, 0.08);
}

.card-header-flex {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 25px;
    padding-bottom: 15px;
    border-bottom: 1px solid #e2e8f0;
}

.form-title {
    font-size: 1.35rem;
    color: var(--vivo-purple-dark);
    font-weight: 700;
}

.btn-menu-back {
    background-color: #f1f5f9;
    color: var(--vivo-purple);
    border: 1px solid #cbd5e1;
    padding: 6px 14px;
    border-radius: 8px;
    text-decoration: none;
    font-weight: 600;
    font-size: 0.88rem;
    transition: all 0.2s ease;
}

.btn-menu-back:hover {
    background-color: var(--vivo-purple);
    color: #ffffff;
}

.form-group {
    margin-bottom: 20px;
    text-align: left;
}

.form-label {
    display: block;
    font-weight: 700;
    font-size: 0.9rem;
    color: #334155;
    margin-bottom: 6px;
}

.form-input, .form-select, .form-textarea, .form-input-file {
    width: 100%;
    padding: 12px 14px;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    font-size: 0.95rem;
    color: #1e293b;
    background-color: #f8fafc;
    transition: border-color 0.2s ease;
}

.form-input:focus, .form-select:focus, .form-textarea:focus {
    outline: none;
    border-color: var(--vivo-purple);
    background-color: #ffffff;
}

.btn-gps-action {
    width: 100%;
    background-color: #f1f5f9;
    color: var(--vivo-purple-dark);
    border: 1px solid var(--vivo-purple-light);
    padding: 10px;
    border-radius: 8px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s ease;
}

.btn-gps-action:hover {
    background-color: #e9d5ff;
}

.gps-text-status {
    font-size: 0.85rem;
    color: #64748b;
    margin-top: 6px;
}

.btn-submit {
    width: 100%;
    background-color: var(--vivo-purple);
    color: #ffffff;
    border: none;
    padding: 14px;
    border-radius: 10px;
    font-size: 1.05rem;
    font-weight: 700;
    cursor: pointer;
    box-shadow: 0 4px 10px rgba(102, 0, 153, 0.25);
    transition: background 0.2s ease;
    margin-top: 10px;
}

.btn-submit:hover {
    background-color: var(--vivo-purple-dark);
}