const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const snmp = require('net-snmp');
const path = require('path');
const app = express();

app.use(express.json());
app.use(express.static('public'));

const db = new sqlite3.Database('./banco.db');

// Inicialização do Banco
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS impressoras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT, ip TEXT, modelo TEXT, localizacao TEXT, comunidade TEXT, tipo TEXT, material TEXT
    )`);
    // Adiciona coluna material caso a tabela já exista (migração segura)
    db.run(`ALTER TABLE impressoras ADD COLUMN material TEXT`).catch?.(() => {});
    db.run(`ALTER TABLE impressoras ADD COLUMN tipo TEXT`).catch?.(() => {});
    db.run(`CREATE TABLE IF NOT EXISTS estoque (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        modelo TEXT, insumo TEXT, quantidade INTEGER, estado TEXT,
        UNIQUE(modelo, insumo, estado)
    )`);
});

// --- FUNÇÃO SNMP ---
function obterDadosSNMP(ip, comunidade) {
    return new Promise((resolve) => {
        const session = snmp.createSession(ip, comunidade || "public", { timeout: 2000, retries: 1 });
        const oids = [
            "1.3.6.1.2.1.43.11.1.1.8.1.1", "1.3.6.1.2.1.43.11.1.1.9.1.1",
            "1.3.6.1.2.1.43.11.1.1.8.1.2", "1.3.6.1.2.1.43.11.1.1.9.1.2",
            "1.3.6.1.2.1.43.11.1.1.8.1.3", "1.3.6.1.2.1.43.11.1.1.9.1.3",
            "1.3.6.1.2.1.43.11.1.1.8.1.4", "1.3.6.1.2.1.43.11.1.1.9.1.4"
        ];
        session.get(oids, (error, varbinds) => {
            if (error) resolve({ online: false, suprimentos: [] });
            else {
                const cores = ["Preto", "Ciano", "Magenta", "Amarelo"];
                const suprimentos = [];
                for (let i = 0; i < cores.length; i++) {
                    const max = varbinds[i * 2]?.value;
                    const atual = varbinds[i * 2 + 1]?.value;
                    if (max > 0) {
                        let perc = Math.round((atual / max) * 100);
                        suprimentos.push({ nome: cores[i], percentual: perc < 0 ? 0 : (perc > 100 ? 100 : perc) });
                    }
                }
                resolve({ online: true, suprimentos });
            }
            session.close();
        });
    });
}

// --- ROTAS ---

app.get('/api/dashboard', (req, res) => {
    db.all("SELECT * FROM impressoras", [], async (err, rows) => {
        if (err) return res.status(500).json({ erro: err.message });
        const promessas = rows.map(async (imp) => {
            const snmpData = await obterDadosSNMP(imp.ip, imp.comunidade);
            return { ...imp, online: snmpData.online, suprimentos: snmpData.suprimentos };
        });
        const resultados = await Promise.all(promessas);
        res.json(resultados);
    });
});

app.post('/api/impressoras', (req, res) => {
    const { nome, ip, modelo, localizacao, comunidade, tipo, material } = req.body;
    db.run(`INSERT INTO impressoras (nome, ip, modelo, localizacao, comunidade, tipo, material) VALUES (?,?,?,?,?,?,?)`,
        [nome, ip, modelo, localizacao, comunidade || 'public', tipo || 'Colorido', material || 'Toner'], (err) => {
            if (err) res.status(500).json({ erro: err.message });
            else res.json({ sucesso: true });
        });
});

// ✅ ROTA ADICIONADA — editar impressora existente
app.put('/api/impressoras/:id', (req, res) => {
    const { fabricante, modelo, ip, localizacao } = req.body;
    db.run(
        `UPDATE impressoras SET nome = ?, modelo = ?, ip = ?, localizacao = ? WHERE id = ?`,
        [fabricante, modelo, ip, localizacao, req.params.id],
        function (err) {
            if (err) return res.status(500).json({ erro: err.message });
            if (this.changes === 0) return res.status(404).json({ erro: 'Impressora não encontrada' });
            res.json({ sucesso: true });
        }
    );
});

app.delete('/api/impressoras/:id', (req, res) => {
    db.run("DELETE FROM impressoras WHERE id = ?", req.params.id, (err) => {
        res.json({ sucesso: !err });
    });
});

// ROTAS DE ESTOQUE
app.get('/api/estoque', (req, res) => {
    db.all("SELECT * FROM estoque ORDER BY modelo ASC, estado ASC", [], (err, rows) => {
        res.json(rows);
    });
});

app.post('/api/estoque', (req, res) => {
    const { modelo, insumo, quantidade, estado } = req.body;
    db.run(`INSERT INTO estoque (modelo, insumo, quantidade, estado) VALUES (?,?,?,?) 
            ON CONFLICT(modelo, insumo, estado) DO UPDATE SET quantidade = excluded.quantidade`,
        [modelo, insumo, quantidade, estado], (err) => {
            if (err) res.status(500).json({ erro: err.message });
            else res.json({ sucesso: true });
        });
});

app.delete('/api/estoque/:id', (req, res) => {
    db.run("DELETE FROM estoque WHERE id = ?", req.params.id, (err) => {
        res.json({ sucesso: !err });
    });
});

app.listen(3000, () => console.log("🚀 Servidor em http://localhost:3000"));