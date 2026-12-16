/* ============================================================================
 aquecimento.js — Extração bruta do estudo Aquecimento × Jogo 2026 (UFSC)
 ----------------------------------------------------------------------------
 Fortaleza EC · Fisiologia

 Chamado pelo api/mdp.js quando a URL tem ?aquecimento=...  (o projeto está no
 limite de 12 funções da Vercel Hobby: este módulo mora na raiz, como lesoes.js).
 SÓ LEITURA: nada é gravado na Catapult.

 Uso:
   /api/mdp?aquecimento=sonda&date=28/11/2026  → um jogo, em JSON
   /api/mdp?aquecimento=csv&parte=1            → jogos 1 a 17 em CSV
   ... parte=2, 3 e 4                          → 18–34, 35–51, 52–68

 Regras:
   - Jogo = atividade com período 1tempo E 2tempo.
   - Aquecimento = só o bloco PRINCIPAL: o primeiro período com "aquec" no nome
     que termina antes do 1tempo (decisão do Felipe, 14/12/2026). Pré-1T e
     pré-2T não entram.
   - Suplentes = blocos de aquecimento dos reservas durante o jogo (pedido do
     Felipe, 16/12/2026). Saem com tipo SUP, um por bloco, sem soma.
   - Uma linha por atleta × período. Sem somas aqui: períodos 2tempo, 2tempo1…
     se sobrepõem, e a consolidação é feita e conferida depois.
   - Atleta identificado só pelo ID do Cadastro, sem nome.
   - Sem FC (decisão do Felipe, 14/12/2026).
   - Qualquer falha derruba o arquivo inteiro: nunca sai CSV incompleto.
 ============================================================================ */

const BASE = 'https://connect-us.catapultsports.com/api/v6';
const INICIO = Date.UTC(2026, 0, 1, 3) / 1000;   // 01/01/2026 00:00 BRT
const FIM = Date.UTC(2027, 0, 1, 3) / 1000;
const CHUNK = 60 * 86400;
const POR_PARTE = 17;

// Slugs confirmados em GET /parameters em 14/12/2026 (nome oficial ao lado)
export const SLUGS = [
  'total_duration', 'total_distance', 'max_vel',
  'velocity_band1_total_distance', 'velocity_band2_total_distance', 'velocity_band3_total_distance',
  'velocity_band4_total_distance', 'velocity_band5_total_distance', 'velocity_band6_total_distance',
  'velocity_band7_total_distance',
  'gen2_velocity_band6_total_effort_count',        // Velocity B6+ Total # Efforts (Gen 2)
  'velocity_band6_total_effort_count', 'velocity_band7_total_effort_count',  // só conferência
  'gen2_acceleration_band3_total_distance', 'gen2_acceleration_band3_total_effort_count', // Decel B1  -2 a -3
  'gen2_acceleration_band2_total_distance', 'gen2_acceleration_band2_total_effort_count', // Decel B2  -3 a -4
  'gen2_acceleration_band1_total_distance', 'gen2_acceleration_band1_total_effort_count', // Decel B3  -4 a -10
  'max_effort_deceleration',                       // Max Deceleration
  'gen2_acceleration_band6_total_distance', 'gen2_acceleration_band6_total_effort_count', // Accel B1  2 a 3
  'gen2_acceleration_band7_total_distance', 'gen2_acceleration_band7_total_effort_count', // Accel B2  3 a 4
  'gen2_acceleration_band8_total_distance', 'gen2_acceleration_band8_total_effort_count', // Accel B3  4 a 10
  'max_effort_acceleration',                       // Max Acceleration
];
const FIXAS = ['jogo', 'data', 'activity_id', 'atleta_id', 'tipo', 'periodo', 'periodo_ini', 'periodo_fim',
  'atleta_ini', 'atleta_fim'];

const espera = ms => new Promise(s => setTimeout(s, ms));

async function catapult(path, token, body) {
  let delay = 1000;
  for (let i = 0; ; i++) {
    const r = await fetch(`${BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if ([429, 500, 502, 503, 504].includes(r.status) && i < 3) { await espera(delay); delay *= 2; continue; }
    if (!r.ok) throw new Error(`Catapult HTTP ${r.status} em ${path.split('?')[0]}`);
    return r.json();
  }
}

const dataBRT = u => {
  const d = new Date((u - 3 * 3600) * 1000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};

export function classificar(nome) {
  const n = String(nome || '').toLowerCase();
  if (/1\s*goleiro|2\s*goleiro/.test(n)) return 'goleiro';
  if (/1\s*tempo/.test(n)) return '1T';
  if (/2\s*tempo/.test(n)) return '2T';
  if (/^\s*supl?entes?/.test(n)) return 'SUP';   // "Suplentes1", "Suplente2" e o erro "Supentes3"
  return null;
}

// Bloco principal: o primeiro "aquec" que termina antes do apito (folga de 60 s)
export function aquecimentoPrincipal(periodos) {
  const t1 = Math.min(...periodos.filter(p => classificar(p.name) === '1T').map(p => +p.start_time));
  return periodos
    .filter(p => /aquec/i.test(p.name || '') && +p.end_time <= t1 + 60)
    .sort((a, b) => a.start_time - b.start_time)[0] || null;
}

// "16 LUCAS.SASHA" → "16" · "F373 SALVADOR" → "F373"
export const idCadastro = nome => (String(nome || '').trim().match(/^(F?\d+)\b/i) || [])[1] || '';

async function listarJogos(token) {
  const vistos = new Map();
  for (let s = INICIO; s < Math.min(FIM, Date.now() / 1000); s += CHUNK) {
    for (const a of await catapult(`/activities?start_time=${s}&end_time=${s + CHUNK - 1}`, token)) vistos.set(a.id, a);
  }
  return [...vistos.values()]
    .filter(a => ['1T', '2T'].every(t => (a.periods || []).some(p => classificar(p.name) === t)))
    .sort((a, b) => a.start_time - b.start_time)
    .map((a, i) => ({ ...a, n: i + 1, data: dataBRT(a.start_time) }));
}

async function linhasDoJogo(jogo, token) {
  const aq = aquecimentoPrincipal(jogo.periods);
  if (!aq) throw new Error(`${jogo.data}: aquecimento principal não encontrado`);
  const porId = new Map(jogo.periods.map(p => [p.id, p]));
  const stats = await catapult('/stats', token, {
    filters: [{ name: 'activity_id', comparison: '=', values: [jogo.id] }],
    parameters: SLUGS, group_by: ['period', 'athlete'],
  });
  if (!Array.isArray(stats) || !stats.length) throw new Error(`${jogo.data}: /stats vazio`);
  const ausentes = SLUGS.filter(s => stats.every(x => x[s] === undefined));
  if (ausentes.length) throw new Error(`${jogo.data}: campos não devolvidos: ${ausentes.join(', ')}`);

  const linhas = [];
  for (const x of stats) {
    const tipo = x.period_id === aq.id ? 'AQ' : classificar(x.period_name);
    if (!tipo) continue;
    const id = idCadastro(x.athlete_name);
    if (!id) throw new Error(`${jogo.data}: atleta sem ID no nome`);
    const p = porId.get(x.period_id) || {};
    const l = {
      jogo: jogo.n, data: jogo.data, activity_id: jogo.id, atleta_id: id, tipo, periodo: String(x.period_name).trim(),
      periodo_ini: p.start_time ?? '', periodo_fim: p.end_time ?? '',
      atleta_ini: x.start_time ?? '', atleta_fim: x.end_time ?? '',
    };
    for (const s of SLUGS) l[s] = x[s] ?? '';
    linhas.push(l);
  }
  return linhas;
}

export function paraCSV(linhas) {
  const cols = [...FIXAS, ...SLUGS];
  const cel = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  return [cols.join(','), ...linhas.map(l => cols.map(c => cel(l[c])).join(','))].join('\n') + '\n';
}

export default async function handlerAquecimento(req, res, token) {
  const { aquecimento: modo, date, parte } = req.query;
  res.setHeader('Cache-Control', 'no-store');
  const jogos = await listarJogos(token);

  if (modo === 'sonda') {
    const jogo = jogos.find(j => j.data === date);
    if (!jogo) return res.status(404).json({ error: `Nenhum jogo em ${date}`, jogosNaTemporada: jogos.length });
    return res.status(200).json({ jogosNaTemporada: jogos.length, linhas: await linhasDoJogo(jogo, token) });
  }
  if (modo === 'csv') {
    const total = Math.ceil(jogos.length / POR_PARTE);
    const n = Number(parte);
    if (!Number.isInteger(n) || n < 1 || n > total) return res.status(400).json({ error: `Use parte=1 a ${total}` });
    const linhas = [];
    for (const j of jogos.slice((n - 1) * POR_PARTE, n * POR_PARTE)) linhas.push(...await linhasDoJogo(j, token));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="aquecimento_bruto_parte${n}de${total}.csv"`);
    return res.status(200).send(paraCSV(linhas));
  }
  return res.status(400).json({ error: 'Use aquecimento=sonda&date=DD/MM/AAAA ou aquecimento=csv&parte=N' });
}
